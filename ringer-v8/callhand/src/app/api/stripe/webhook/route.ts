import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { stripe, planFromPriceId } from "@/lib/billing/stripe";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { env } from "@/lib/env";

/**
 * Stripe webhook. In the Stripe dashboard, send these events here:
 * checkout.session.completed, customer.subscription.created,
 * customer.subscription.updated, customer.subscription.deleted
 */
export async function POST(req: Request) {
  const sig = req.headers.get("stripe-signature");
  const body = await req.text();
  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(body, sig ?? "", env("STRIPE_WEBHOOK_SECRET"));
  } catch (err) {
    console.error("Stripe signature check failed", err);
    return NextResponse.json({ error: "bad signature" }, { status: 400 });
  }

  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.subscription) {
        const sub = await stripe().subscriptions.retrieve(String(session.subscription));
        await syncSubscription(sub, session.client_reference_id);
      }
      break;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      await syncSubscription(event.data.object as Stripe.Subscription, null);
      break;
  }
  return NextResponse.json({ received: true });
}

async function syncSubscription(sub: Stripe.Subscription, companyIdHint: string | null) {
  const db = supabaseAdmin();
  const companyId = companyIdHint ?? sub.metadata?.company_id ?? null;
  const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer.id;

  // Plan comes from whichever base price is on the subscription (the metered overage item is ignored).
  let plan: string | null = null;
  let periodStart: number | null = null;
  for (const item of sub.items.data) {
    const p = planFromPriceId(item.price.id);
    if (p) {
      plan = p;
      periodStart = item.current_period_start;
    }
  }

  const patch: Record<string, unknown> = {
    stripe_customer_id: customerId,
    stripe_subscription_id: sub.id,
    subscription_status: sub.status === "incomplete_expired" ? "canceled" : sub.status,
  };
  if (plan) patch.plan = plan;
  if (periodStart) patch.current_period_start = new Date(periodStart * 1000).toISOString();

  if (companyIdHint && sub.metadata?.company_id && sub.metadata.company_id !== companyIdHint)
    throw Error("Subscription shop mismatch");
  // Ignore unrelated sandbox/CLI subscriptions only when there is no company hint.
  // A missing explicitly linked company remains an error rather than silently succeeding.
  if (!companyId) {
    const { data: company, error: lookupError } = await db
      .from("companies")
      .select("id")
      .eq("stripe_customer_id", customerId)
      .maybeSingle();
    if (lookupError) throw Error("Subscription company lookup failed");
    if (!company) {
      console.info("Ignoring Stripe subscription with no matching RINGER company", {
        event: "unmatched_subscription",
      });
      return;
    }
  }

  const q = db.from("companies").update(patch).eq("stripe_customer_id", customerId);
  const { error } = await (companyId ? q.eq("id", companyId) : q).select("id").single();
  if (error) throw Error("Subscription sync incomplete");
}
