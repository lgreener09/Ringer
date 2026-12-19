import { NextResponse } from "next/server";
import { requireCompany } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { stripe, basePriceId, overagePriceId } from "@/lib/billing/stripe";
import { PLANS, type PlanId } from "@/lib/plans";

/** Form POST from the billing page: starts Stripe Checkout for the chosen plan. */
export async function POST(req: Request) {
  const { role, company, userId } = await requireCompany();
  if (role !== "owner") return NextResponse.json({ error: "Shop owner required" }, { status: 403 });
  const form = await req.formData();
  const plan = String(form.get("plan") ?? "") as PlanId;
  if (!Object.hasOwn(PLANS, plan)) return NextResponse.json({ error: "unknown plan" }, { status: 400 });

  if (company.subscription_status === "active" || company.subscription_status === "past_due" ||
      (company.stripe_subscription_id && company.subscription_status !== "canceled")) {
    return NextResponse.json({ error: "Manage the existing subscription in billing." }, { status: 409 });
  }
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? new URL(req.url).origin;
  // Validate the full price configuration before creating or linking a customer.
  let base: string;
  let overage: string | null;
  try {
    base = basePriceId(plan);
    overage = overagePriceId(plan);
  } catch {
    return NextResponse.json({ error: "Plan pricing unavailable." }, { status: 503 });
  }
  if (!base?.trim() || (PLANS[plan].overagePerMinuteCad != null && !overage?.trim())) {
    return NextResponse.json({ error: "Plan pricing unavailable." }, { status: 503 });
  }
  const s = stripe();

  // One Stripe customer per shop, created on first checkout.
  let customerId = (company as { stripe_customer_id?: string | null }).stripe_customer_id ?? null;
  if (!customerId) {
    const customer = await s.customers.create({
      name: company.name,
      metadata: { company_id: company.id, created_by: userId },
    });
    customerId = customer.id;
    const linked = await supabaseAdmin().from("companies")
      .update({ stripe_customer_id: customerId }).eq("id", company.id)
      .is("stripe_customer_id", null).select("id").maybeSingle();
    if (linked.error || !linked.data) {
      return NextResponse.json({ error: "Could not link billing. Refresh before retrying." }, { status: 503 });
    }
  }

  const lineItems: { price: string; quantity?: number }[] = [{ price: base, quantity: 1 }];

  if (overage) lineItems.push({ price: overage }); // metered: no quantity

  const session = await s.checkout.sessions.create({
    mode: "subscription",
    customer: customerId,
    client_reference_id: company.id,
    line_items: lineItems,
    subscription_data: { metadata: { company_id: company.id, plan } },
    automatic_tax: { enabled: process.env.STRIPE_AUTOMATIC_TAX === "true" },
    customer_update: process.env.STRIPE_AUTOMATIC_TAX === "true" ? { address: "auto" } : undefined,
    allow_promotion_codes: true,
    success_url: `${appUrl}/dashboard/billing?success=1`,
    cancel_url: `${appUrl}/dashboard/billing`,
  });

  if (!session.url) return NextResponse.json({ error: "Checkout unavailable." }, { status: 503 });
  return NextResponse.redirect(session.url, 303);
}
