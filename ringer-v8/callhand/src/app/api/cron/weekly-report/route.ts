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
  const db = supabaseAdmin();
  const since = new Date(Date.now() - 7 * 24 * 3600_000).toISOString();

  const { data: companies } = await db.from("companies").select("*").eq("is_demo", false);
  let sent = 0;
  for (const c of companies ?? []) {
    if (!c.owner_phone || c.weekly_report === false || !isServiceActive(c.subscription_status)) continue;
    const [{ data: calls }, { data: jobs }] = await Promise.all([
      db.from("calls").select("created_at").eq("company_id", c.id).gte("created_at", since),
      db.from("jobs").select("urgency, source, scheduled_start").eq("company_id", c.id).gte("created_at", since),
    ]);
    const callCount = calls?.length ?? 0;
    if (!callCount && !jobs?.length) continue; // nothing to report; don't send an empty text
    const afterHours = (calls ?? []).filter((k) => isAfterHours(k.created_at, c.timezone, c.business_hours)).length;
    const booked = (jobs ?? []).filter((j) => j.scheduled_start).length;
    const emergencies = (jobs ?? []).filter((j) => j.urgency === "emergency").length;
    const emails = (jobs ?? []).filter((j) => j.source === "email").length;

    const parts = [
      `${callCount} call${callCount === 1 ? "" : "s"} answered${afterHours ? ` (${afterHours} after hours)` : ""}`,
      `${booked} job${booked === 1 ? "" : "s"} booked`,
      emergencies ? `${emergencies} emergenc${emergencies === 1 ? "y" : "ies"} sent to on-call` : null,
      emails ? `${emails} from email` : null,
    ].filter(Boolean);
    await sendSms(c.owner_phone, `${APP_NAME} last week for ${c.name}: ${parts.join(", ")}. Details: ${process.env.NEXT_PUBLIC_APP_URL ?? ""}/dashboard`);
    sent++;
  }
  return NextResponse.json({ sent });
}
