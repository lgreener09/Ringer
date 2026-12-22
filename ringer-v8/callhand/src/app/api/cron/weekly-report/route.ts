import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { cronAuthorized } from "@/lib/cron";
import { isAfterHours } from "@/lib/hours";
import { isServiceActive } from "@/lib/plans";
import { sendSms } from "@/lib/notify";
import { APP_NAME } from "@/lib/env";

/**
 * Runs Monday mornings. Texts each owner what their line did last week, so
 * the value is visible every week. Only counts and nothing about customers.
 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const since = new Date(Date.now() - 7 * 24 * 3600_000).toISOString();
  const db = supabaseAdmin();
  const shops = await Promise.resolve().then(() => db.from("companies")
    .select("id,name,owner_phone,weekly_report,subscription_status,is_demo,timezone,business_hours", { count: "exact" })
    .eq("is_demo", false)).catch(() => null);
  const companies = shops?.data;
  if (shops?.error || !Array.isArray(companies) || shops?.count !== companies.length ||
      companies.some(c => typeof c?.id !== "string" || !c.id.trim() || c.is_demo !== false) ||
      new Set(companies.map(c => c.id)).size !== companies.length)
    return NextResponse.json({ error: "Shops unavailable" }, { status: 503 });

  let sent = 0, failed = 0;
  for (const c of companies) {
    if (!c.owner_phone || c.weekly_report === false || !isServiceActive(c.subscription_status)) continue;
    try {
      const [callResult, jobResult] = await Promise.all([
        db.from("calls").select("id, company_id, created_at", { count: "exact" }).eq("company_id", c.id).gte("created_at", since),
        db.from("jobs").select("id, company_id, urgency, source, scheduled_start", { count: "exact" }).eq("company_id", c.id).gte("created_at", since),
      ]);
      const calls = callResult.data, jobs = jobResult.data;
      // Do not turn failed or partial reads into a report of zero activity.
      if (callResult.error || jobResult.error || !Array.isArray(calls) || !Array.isArray(jobs) ||
          callResult.count !== calls.length || jobResult.count !== jobs.length ||
          [calls, jobs].some(rows => rows.some(row => row?.company_id !== c.id || !row.id) ||
            new Set(rows.map(row => row.id)).size !== rows.length)) {
        failed++;
        continue;
      }
      const callCount = calls.length;
      if (!callCount && !jobs.length) continue; // nothing to report; don't send an empty text
      const afterHours = calls.filter((k) => isAfterHours(k.created_at, c.timezone, c.business_hours)).length;
      const booked = jobs.filter((j) => j.scheduled_start).length;
      const emergencies = jobs.filter((j) => j.urgency === "emergency").length;
      const emails = jobs.filter((j) => j.source === "email").length;

      const parts = [
        `${callCount} call${callCount === 1 ? "" : "s"} recorded${afterHours ? ` (${afterHours} after hours)` : ""}`,
        `${booked} job${booked === 1 ? "" : "s"} booked`,
        emergencies ? `${emergencies} emergenc${emergencies === 1 ? "y" : "ies"} recorded` : null,
        emails ? `${emails} from email` : null,
      ].filter(Boolean);
      const result = await sendSms(c.owner_phone, `${APP_NAME} last week for ${c.name}: ${parts.join(", ")}. Details: ${process.env.NEXT_PUBLIC_APP_URL ?? ""}/dashboard`);
      if (result === "accepted") sent++;
      else failed++;
    } catch {
      failed++;
    }
  }
  // Do not invite a replay of already accepted messages after partial success.
  return NextResponse.json({ sent, failed });
}
