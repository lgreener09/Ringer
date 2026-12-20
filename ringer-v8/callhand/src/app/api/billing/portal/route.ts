import { billingAllowed } from "@/lib/billing/access";
import { NextResponse } from "next/server";
import { requireCompany } from "@/lib/supabase/server";
import { stripe } from "@/lib/billing/stripe";

/** Form POST from the billing page: opens Stripe's customer portal (card, invoices, cancel). */
export async function POST(req: Request) {
  const { company, role } = await requireCompany();
  const form = await req.formData();
  if (!billingAllowed(role, company.is_demo, company.id, form.get("company_id")))
    return NextResponse.json({ error: "Owner access required" }, { status: 403 });
  const customerId = (company as { stripe_customer_id?: string | null }).stripe_customer_id;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? new URL(req.url).origin;
  if (!customerId || !process.env.STRIPE_SECRET_KEY) return NextResponse.redirect(`${appUrl}/dashboard/billing`, 303);

  const session = await stripe().billingPortal.sessions.create({
    customer: customerId,
    return_url: `${appUrl}/dashboard/billing`,
  });
  return NextResponse.redirect(session.url, 303);
}
