import { addMonths } from "date-fns";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getPlan } from "@/lib/plans";
import { sendOwnerSummary } from "@/lib/notify";
import { reportOverageMinutes } from "@/lib/billing/stripe";

export interface UsageCompany {
  id: string;
  plan: string;
  current_period_start: string;
  stripe_customer_id: string | null;
  subscription_status: string | null;
  owner_phone: string | null;
  is_demo?: boolean;
}

/**
 * Start of the current monthly period. Stripe-managed shops get it synced by the
 * webhook; for pilots/trials we roll forward from the stored date month by month.
 */
export function periodStart(company: Pick<UsageCompany, "current_period_start">, now = new Date()): Date {
  let start = new Date(company.current_period_start);
  while (addMonths(start, 1) <= now) start = addMonths(start, 1);
  return start;
}

export async function minutesUsed(companyId: string, since: Date, db: ReturnType<typeof supabaseAdmin>): Promise<number> {
  let seconds = 0;
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db.from("calls").select("duration_seconds")
      .eq("company_id", companyId).gte("created_at", since.toISOString())
      .order("created_at").order("id").range(offset, offset + 499);
    if (error || !data) throw Error("Usage lookup failed");
    seconds += data.reduce((sum, r) => sum + (r.duration_seconds ?? 0), 0);
    if (data.length < 500) break;
  }
  // Round each period total up to whole minutes, like carriers do.
  return Math.ceil(seconds / 60);
}

export interface UsageSummary {
  periodStart: Date;
  periodEnd: Date;
  used: number;
  included: number;
  percent: number;
  overage: number;
}

// The dashboard passes its signed-in client. Only backend tasks use the admin client.
export async function usageSummary(company: UsageCompany, db: ReturnType<typeof supabaseAdmin>): Promise<UsageSummary> {
  const start = periodStart(company);
  const used = await minutesUsed(company.id, start, db);
  const included = getPlan(company.plan).includedMinutes;
  return {
    periodStart: start,
    periodEnd: addMonths(start, 1),
    used,
    included,
    percent: included ? Math.round((used / included) * 100) : 0,
    overage: Math.max(0, used - included),
  };
}

/** Starter shops past 150% get a short message-taking assistant to keep costs bounded. */
export async function shouldThrottle(company: UsageCompany): Promise<boolean> {
  const plan = getPlan(company.plan);
  if (plan.overagePerMinuteCad !== null || company.is_demo) return false;
  const u = await usageSummary(company, supabaseAdmin());
  return u.percent >= 150;
}

/**
 * Call after each finished call: texts the owner at 80/100/150% (once each per
 * period) and reports any new overage minutes to Stripe for plans that bill overage.
 */
export async function afterCallUsage(company: UsageCompany): Promise<void> {
  if (company.is_demo) return;
  const db = supabaseAdmin();
  const plan = getPlan(company.plan);
  const u = await usageSummary(company, db);

  for (const level of [80, 100, 150]) {
    if (u.percent < level) continue;
    const { error } = await db
      .from("usage_alerts")
      .insert({ company_id: company.id, period_start: u.periodStart.toISOString(), level });
    if (error) continue; // already sent this period (primary key conflict)
    const msg =
      plan.overagePerMinuteCad === null
        ? level >= 150
          ? `You're at ${u.used} of ${u.included} minutes this month. Calls are now kept short (message only). Upgrade to Pro for full coverage.`
          : `You've used ${u.used} of your ${u.included} minutes this month. Upgrade to Pro for ${getPlan("pro").includedMinutes} minutes and booking.`
        : `You've used ${u.used} of ${u.included} included minutes this month. Extra minutes are $${plan.overagePerMinuteCad.toFixed(2)} each.`;
    await sendOwnerSummary(company.owner_phone, msg);
  }

  if (plan.overagePerMinuteCad !== null && u.overage > 0 && company.stripe_customer_id && company.subscription_status === "active") {
    const period = u.periodStart.toISOString();
    // One reservation may predate this call. Finish it, then report only the remainder.
    for (let pass = 0; pass < 2; pass++) {
      const { data, error } = await db.rpc("reserve_usage", {
        p_shop: company.id, p_customer: company.stripe_customer_id, p_period: period, p_total: u.overage,
      }).maybeSingle();
      if (error) throw Error("Usage reservation needs review");
      if (!data) return;
      const range = data as { previous_total: number; next_total: number; event_time: number };
      const key = ["ringer",company.id,u.periodStart.getTime(),range.previous_total,range.next_total].join("-");
      const ok = await reportOverageMinutes(company.stripe_customer_id, range.next_total - range.previous_total, key, Number(range.event_time));
      if (!ok) throw Error("Meter submission incomplete");
      const saved = await db.from("usage_reports").update({
        overage_minutes_reported: range.next_total, pending_until_minute: null, pending_since: null,
        pending_customer: null, updated_at: new Date().toISOString(),
      }).eq("company_id",company.id).eq("period_start",period).eq("pending_customer",company.stripe_customer_id)
        .eq("pending_until_minute",range.next_total).eq("overage_minutes_reported",range.previous_total);
      if (saved.error) throw Error("Usage confirmation incomplete");
      if (range.next_total >= u.overage) return;
    }
  }
}
