import type Stripe from "stripe";
import { PLANS, type PlanId } from "@/lib/plans";
import { basePriceId, overagePriceId } from "./stripe";

// Check the actual Stripe objects before creating a customer or a checkout session.
export async function checkCatalog(s: Stripe, id: PlanId) {
  const plan = PLANS[id];
  const base = basePriceId(id);
  const extra = overagePriceId(id);
  const live = process.env.VERCEL_ENV === "production";
  const validate = async (priceId: string, amount: number, usage: "licensed" | "metered") => {
    const p = await s.prices.retrieve(priceId);
    const r = p.recurring;
    if (!p.active || p.livemode !== live || p.currency !== "cad" || p.billing_scheme !== "per_unit" ||
        p.unit_amount !== Math.round(100 * amount) || p.transform_quantity ||
        r?.interval !== "month" || r.interval_count !== 1 || r.usage_type !== usage ||
        p.tax_behavior === "inclusive") throw Error("Unexpected plan price");
    return r.meter;
  };
  await validate(base, plan.priceCad, "licensed");
  if (plan.overagePerMinuteCad !== null) {
    if (!extra) throw Error("Missing overage price");
    const meterId = await validate(extra, plan.overagePerMinuteCad, "metered");
    if (!meterId) throw Error("Missing usage meter");
    const m = await s.billing.meters.retrieve(meterId);
    if (m.status !== "active" || m.livemode !== live || m.event_name !== process.env.STRIPE_METER_EVENT_NAME ||
        m.default_aggregation.formula !== "sum" || m.event_time_window ||
        m.customer_mapping.event_payload_key !== "stripe_customer_id" || m.value_settings.event_payload_key !== "value")
      throw Error("Unexpected usage meter");
  }
}
