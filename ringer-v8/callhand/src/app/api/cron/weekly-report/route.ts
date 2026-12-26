import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { cronAuthorized } from "@/lib/cron";
import { isAfterHours } from "@/lib/hours";
import { isServiceActive } from "@/lib/plans";
import { smsConfigured, trackedSms } from "@/lib/notify";
import { APP_NAME } from "@/lib/env";
import { reportWeek } from "@/lib/weekly-report";

/** Fail closed on a PostgREST row limit or partial/failed result. */
function complete<T>(result: { data: T[] | null; count: number | null; error: unknown }): T[] {
  if (result.error || !Array.isArray(result.data) || result.count !== result.data.length) {
    throw Error("Incomplete weekly report data");
  }
  return result.data;
}

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  // Preview/local cron secrets must never trigger real owner texts.
  if (process.env.VERCEL_ENV !== "production" || process.env.RINGER_DEPLOYMENT_ENV === "sandbox") return NextResponse.json({ skipped: "non_production" });
  if (!smsConfigured()) return NextResponse.json({ error: "SMS unavailable" }, { status: 503 });

  const totals = { accepted: 0, unconfirmed: 0, suppressed: 0, failed: 0 };
  try {
    const db = supabaseAdmin();
    const now = new Date();
    const companies = complete(await db.from("companies")
      .select("id,name,owner_phone,weekly_report,subscription_status,timezone,business_hours", { count: "exact" })
      .eq("is_demo", false).eq("weekly_report", true));
    for (const c of companies) {
      if (!c.owner_phone || c.weekly_report !== true || !isServiceActive(c.subscription_status)) continue;
      try {
        const week = reportWeek(c.timezone, now);
        const [callResult, jobResult] = await Promise.all([
          db.from("calls").select("created_at", { count: "exact" })
            .eq("company_id", c.id).gte("created_at", week.from).lt("created_at", week.to),
          db.from("jobs").select("urgency,source,status,scheduled_start", { count: "exact" })
            .eq("company_id", c.id).gte("created_at", week.from).lt("created_at", week.to),
        ]);
        const calls = complete(callResult);
        const jobs = complete(jobResult);
        if (!calls.length && !jobs.length) continue;
        const afterHours = calls.filter(k => isAfterHours(k.created_at, c.timezone, c.business_hours)).length;
        const booked = jobs.filter(j => j.scheduled_start && j.status !== "cancelled").length;
        const emergencies = jobs.filter(j => j.urgency === "emergency").length;
        const emails = jobs.filter(j => j.source === "email").length;
        const parts = [
          calls.length + " call" + (calls.length === 1 ? "" : "s") + " recorded" + (afterHours ? " (" + afterHours + " after hours)" : ""),
          booked + " job" + (booked === 1 ? "" : "s") + " with appointments",
          emergencies ? emergencies + " emergency request" + (emergencies === 1 ? "" : "s") : null,
          emails ? emails + " from email" : null,
        ].filter(Boolean);
        const url = process.env.NEXT_PUBLIC_APP_URL ?? "";
        const body = APP_NAME + " last week for " + c.name + ": " + parts.join(", ") + "." +
          (url ? " Details: " + url + "/dashboard" : "") + " Reply STOP to opt out.";

        // One atomic reservation per tenant and local week; rechecks current
        // settings and destination. Missing migration or lookup errors forbid sending.
        const claim = await db.rpc("reserve_weekly_report", {
          p_company_id: c.id, p_period_start: week.periodStart, p_owner_phone: c.owner_phone,
        });
        if (claim.error || typeof claim.data !== "boolean") throw Error("Weekly report claim unavailable");
        if (!claim.data) { totals.suppressed++; continue; }

        let state = "unknown";
        let sid: string | null = null;
        try {
          const result = await trackedSms(c.owner_phone, body, null);
          sid = typeof result.sid === "string" && result.sid ? result.sid : null;
          if (sid && ["accepted", "queued", "sending", "sent", "delivered"].includes(result.status)) state = "accepted";
          else if (sid && ["failed", "undelivered", "canceled"].includes(result.status)) state = "failed";
        } catch {
          // Submission may have been accepted even though the response was lost.
          // Never automatically resend a reserved report.
        }
        const saved = await db.from("weekly_report_deliveries")
          .update({ state, provider_sid: sid, finished_at: new Date().toISOString() })
          .eq("company_id", c.id).eq("period_start", week.periodStart).eq("state", "sending")
          .select("company_id").maybeSingle();
        if (saved.error || !saved.data) throw Error("Weekly report outcome unavailable");
        if (state === "accepted") totals.accepted++;
        else totals.unconfirmed++;
      } catch {
        totals.failed++;
      }
    }
    return NextResponse.json(totals, { status: totals.failed || totals.unconfirmed ? 503 : 200 });
  } catch {
    return NextResponse.json({ error: "Weekly report unavailable" }, { status: 503 });
  }
}
