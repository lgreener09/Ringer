import type { PlanId } from "@/lib/plans";

export function checkoutReady(plan: PlanId) {
  const key = process.env.STRIPE_SECRET_KEY;
  // Production checkout is an explicit operator-controlled launch decision.
  // A key and price IDs alone do not establish webhook readiness.
  if (process.env.VERCEL_ENV === "production") {
    if (process.env.RINGER_BILLING_LIVE_READY !== "verified" ||
        !/^(sk|rk)_live_[A-Za-z0-9]+$/.test(key ?? "")) return false;
  } else if (!/^(sk|rk)_test_[A-Za-z0-9]+$/.test(key ?? "")) {
    // Preview and local deployments must never start live checkout.
    return false;
  }
  const price = process.env["STRIPE_PRICE_" + plan.toUpperCase()];
  const meter = plan === "starter" || (process.env.STRIPE_METER_EVENT_NAME &&
    process.env["STRIPE_PRICE_" + plan.toUpperCase() + "_OVERAGE"]);
  return !!(key && price && meter && process.env.STRIPE_WEBHOOK_SECRET);
}

export function billingAllowed(role: string, demo: boolean, shop: string, requested: unknown) {
  return role === "owner" && !demo && shop === requested;
}
