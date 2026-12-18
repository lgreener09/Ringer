import { NextResponse } from "next/server";
import { requireCompany } from "@/lib/supabase/server";
import { stripe } from "@/lib/billing/stripe";

/** Form POST from the billing page: opens Stripe's customer portal (card, invoices, cancel). */
export async function POST(req: Request) {
  const { role, company } = await requireCompany();
  if (role !== "owner") return NextResponse.json({ error: "Shop owner required" }, { status: 403 });
  const customerId = (company as { stripe_customer_id?: string | null }).stripe_customer_id;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? new URL(req.url).origin;
  if (!customerId) return NextResponse.redirect(`${appUrl}/dashboard/billing`, 303);

  const session = await stripe().billingPortal.sessions.create({
    customer: customerId,
    return_url: `${appUrl}/dashboard/billing`,
  });
  return NextResponse.redirect(session.url, 303);
}
