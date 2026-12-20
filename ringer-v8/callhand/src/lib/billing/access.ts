import type { PlanId } from "@/lib/plans";

export function checkoutReady(plan: PlanId) {
  const key = process.env.STRIPE_SECRET_KEY;
  const price = process.env["STRIPE_PRICE_" + plan.toUpperCase()];
  const meter = plan === "starter" || (process.env.STRIPE_METER_EVENT_NAME &&
    process.env["STRIPE_PRICE_" + plan.toUpperCase() + "_OVERAGE"]);
  return !!(key && price && meter && process.env.STRIPE_WEBHOOK_SECRET);
}

export function billingAllowed(role: string, demo: boolean, shop: string, requested: unknown) {
  return role === "owner" && !demo && shop === requested;
}
