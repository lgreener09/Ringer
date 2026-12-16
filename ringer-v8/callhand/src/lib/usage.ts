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
  const { data } = await db
    .from("calls")
    .select("duration_seconds")
    .eq("company_id", companyId)
    .gte("created_at", since.toISOString());
  const seconds = (data ?? []).reduce((sum, r) => sum + (r.duration_seconds ?? 0), 0);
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
          : `You've used ${u.used} of your ${u.included} minutes this month. Upgrade to Pro for 500 minutes and booking.`
        : `You've used ${u.used} of ${u.included} included minutes this month. Extra minutes are $${plan.overagePerMinuteCad.toFixed(2)} each.`;
    await sendOwnerSummary(company.owner_phone, msg);
  }

  if (plan.overagePerMinuteCad !== null && u.overage > 0 && company.stripe_customer_id && company.subscription_status === "active") {
    const { data: rep } = await db
      .from("usage_reports")
      .select("overage_minutes_reported")
      .eq("company_id", company.id)
      .eq("period_start", u.periodStart.toISOString())
      .maybeSingle();
    const already = rep?.overage_minutes_reported ?? 0;
    const delta = u.overage - already;
    if (delta > 0) {
      const ok = await reportOverageMinutes(company.stripe_customer_id, delta);
      if (ok) {
        await db.from("usage_reports").upsert({
          company_id: company.id,
          period_start: u.periodStart.toISOString(),
          overage_minutes_reported: u.overage,
          updated_at: new Date().toISOString(),
        });
      }
    }
  }
}
