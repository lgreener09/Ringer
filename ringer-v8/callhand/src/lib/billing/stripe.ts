import Stripe from "stripe";
import { env } from "@/lib/env";
import type { PlanId } from "@/lib/plans";

let client: Stripe | null = null;
export function stripe(): Stripe {
  if (!client) client = new Stripe(env("STRIPE_SECRET_KEY"));
  return client;
}

/** Base monthly price for each plan (create these in Stripe, in CAD). */
export function basePriceId(plan: PlanId): string {
  return env(`STRIPE_PRICE_${plan.toUpperCase()}`);
}

/** Metered overage price per plan (Pro and Crew only), tied to the call-minutes meter. */
export function overagePriceId(plan: PlanId): string | null {
  if (plan === "starter") return null;
  return process.env[`STRIPE_PRICE_${plan.toUpperCase()}_OVERAGE`] || null;
}

/** Reverse lookup used by the webhook. */
export function planFromPriceId(priceId: string): PlanId | null {
  for (const p of ["starter", "pro", "crew"] as PlanId[]) {
    if (process.env[`STRIPE_PRICE_${p.toUpperCase()}`] === priceId) return p;
  }
  return null;
}

/**
 * Report overage minutes to the Stripe Billing meter. The meter's event name must
 * match STRIPE_METER_EVENT_NAME and aggregate by "sum" of payload.value.
 */
export async function reportOverageMinutes(customerId: string, minutes: number, identifier: string, timestamp: number): Promise<boolean> {
  const eventName = process.env.STRIPE_METER_EVENT_NAME;
  if (!eventName || !process.env.STRIPE_SECRET_KEY) return false;
  try {
    await stripe().billing.meterEvents.create({
      event_name: eventName, identifier, timestamp,
      payload: { stripe_customer_id: customerId, value: String(minutes) },
    }, { idempotencyKey: identifier });
    return true;
  } catch (err) {
    console.error("Stripe meter event failed", (err as { code?: string })?.code);
    return false;
  }
}
