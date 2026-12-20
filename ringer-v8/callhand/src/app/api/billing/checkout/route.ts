import { checkCatalog } from "@/lib/billing/catalog";
import { billingAllowed, checkoutReady } from "@/lib/billing/access";
import { NextResponse } from "next/server";
import { requireCompany } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { stripe, basePriceId, overagePriceId } from "@/lib/billing/stripe";
import { PLANS, type PlanId } from "@/lib/plans";

/** Form POST from the billing page: starts Stripe Checkout for the chosen plan. */
export async function POST(req: Request) {
  const { company, userId, role } = await requireCompany();
  const form = await req.formData();
  if (!billingAllowed(role, company.is_demo, company.id, form.get("company_id")))
    return NextResponse.json({ error: "Owner access required" }, { status: 403 });
  const plan = String(form.get("plan") ?? "") as PlanId;
  if (!Object.prototype.hasOwnProperty.call(PLANS, plan)) return NextResponse.json({ error: "unknown plan" }, { status: 400 });

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? new URL(req.url).origin;
  if (company.stripe_subscription_id && !["canceled","incomplete_expired"].includes(company.subscription_status ?? ""))
    return NextResponse.redirect(new URL("/dashboard/billing", appUrl),303);
  if (!checkoutReady(plan)) return NextResponse.json({error:"Checkout unavailable"},{status:503});
  const s = stripe();
  try { await checkCatalog(s, plan); }
  catch {
    console.error("Stripe plan validation failed", plan);
    return NextResponse.json({ error: "Plan unavailable. No checkout started." }, {status:503});
  }

  // One Stripe customer per shop, created on first checkout.
  let customerId = (company as { stripe_customer_id?: string | null }).stripe_customer_id ?? null;
  if (!customerId) {
    const customer = await s.customers.create({
      name: company.name,
      metadata: { company_id: company.id, created_by: userId },
    }, {idempotencyKey: "shop-customer-" + company.id});
    customerId = customer.id;
    const saved = await supabaseAdmin().from("companies").update({ stripe_customer_id: customerId })
      .eq("id", company.id).is("stripe_customer_id", null).select("id").single();
    if (saved.error) return NextResponse.json({error:"Reload billing before continuing"},{status:409});
  }

  const lineItems: { price: string; quantity?: number }[] = [{ price: basePriceId(plan), quantity: 1 }];
  const overage = overagePriceId(plan);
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

  return NextResponse.redirect(session.url!, 303);
}
