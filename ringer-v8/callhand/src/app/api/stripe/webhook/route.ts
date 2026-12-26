import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { stripe, planFromPriceId, overagePriceId } from "@/lib/billing/stripe";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { env } from "@/lib/env";

function objectId(value: string | { id: string } | null | undefined): string | null {
  return typeof value === "string" ? value : value?.id ?? null;
}

function terminal(status: string | null): boolean {
  return status === "canceled" || status === "incomplete_expired";
}

/** Signed Stripe subscription events. Retrieve current state; event delivery order is not reliable. */
export async function POST(req: Request) {
  const sig = req.headers.get("stripe-signature");
  if (!sig) return NextResponse.json({ error: "bad signature" }, { status: 400 });
  const body = await req.text();
  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(body, sig, env("STRIPE_WEBHOOK_SECRET"));
  } catch {
    console.error("Stripe signature verification unavailable or failed");
    return NextResponse.json({ error: "bad signature" }, { status: 400 });
  }
  const live = process.env.VERCEL_ENV === "production";
  if (event.livemode !== live) {
    return NextResponse.json({ error: "event mode mismatch" }, { status: 400 });
  }

  try {
    let subscriptionId: string | null = null;
    let customerId: string | null = null;
    let companyId: string | null = null;
    let checkout = false;
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;
        if (session.mode !== "subscription") break;
        checkout = true;
        subscriptionId = objectId(session.subscription);
        customerId = objectId(session.customer);
        companyId = session.client_reference_id;
        break;
      }
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        const sub = event.data.object as Stripe.Subscription;
        subscriptionId = sub.id;
        customerId = objectId(sub.customer);
        companyId = sub.metadata?.company_id ?? null;
        break;
      }
      default:
        return NextResponse.json({ received: true });
    }
    if (!subscriptionId || !customerId || !companyId) {
      if (event.type === "checkout.session.completed" && !checkout) return NextResponse.json({ received: true });
      throw Error("Subscription identity incomplete");
    }
    await syncSubscription(subscriptionId, customerId, companyId, live, checkout);
    return NextResponse.json({ received: true });
  } catch {
    // Do not acknowledge unsuccessful persistence: Stripe can retry. Avoid logging PII or secrets.
    console.error("Stripe subscription synchronization requires review");
    return NextResponse.json({ error: "subscription sync incomplete" }, { status: 503 });
  }
}

async function syncSubscription(subscriptionId: string, customerId: string, companyId: string, live: boolean, checkout: boolean) {
  const db = supabaseAdmin();
  // Read before retrieving the provider object. A concurrent successful sync increments
  // the revision and invalidates this snapshot; the losing handler returns 503 for retry.
  const { data: shop, error: lookupError } = await db.from("companies")
    .select("stripe_sync_revision,stripe_subscription_id,subscription_status")
    .eq("id", companyId).eq("stripe_customer_id", customerId).eq("is_demo", false).maybeSingle();
  if (lookupError || !shop || !Number.isSafeInteger(shop.stripe_sync_revision)) {
    throw Error("Subscription company unavailable");
  }
  const sub = await stripe().subscriptions.retrieve(subscriptionId);
  if (sub.id !== subscriptionId || sub.livemode !== live || objectId(sub.customer) !== customerId ||
      sub.metadata?.company_id !== companyId) throw Error("Subscription identity mismatch");

  if (shop.stripe_subscription_id && shop.stripe_subscription_id !== sub.id) {
    // Delayed terminal events from an old subscription must never cancel its successor.
    if (terminal(sub.status)) return;
    // Only a completed Checkout can replace a previously terminal subscription.
    // Compare the two current provider objects; do not infer order from event timestamps.
    if (!checkout || !terminal(shop.subscription_status)) throw Error("Conflicting subscription");
    const old = await stripe().subscriptions.retrieve(shop.stripe_subscription_id);
    if (old.id !== shop.stripe_subscription_id || old.livemode !== live ||
        objectId(old.customer) !== customerId || old.metadata?.company_id !== companyId ||
        !terminal(old.status) || sub.created <= old.created) throw Error("Subscription replacement needs review");
  }

  const baseItems = sub.items.data.filter(item => planFromPriceId(item.price.id));
  const patch: Record<string, unknown> = {
    stripe_subscription_id: sub.id,
    subscription_status: sub.status === "incomplete_expired" ? "canceled" : sub.status,
    stripe_sync_revision: shop.stripe_sync_revision + 1,
  };
  // Terminal states can revoke access to the already-linked subscription even if catalog
  // metadata is no longer available. Never activate an unrecognized or ambiguous plan.
  if (!terminal(sub.status)) {
    if (baseItems.length !== 1 || sub.items.has_more) throw Error("Invalid subscription base price");
    const base = baseItems[0];
    const plan = planFromPriceId(base.price.id)!;
    const extra = overagePriceId(plan);
    const otherItems = sub.items.data.filter(item => item.id !== base.id);
    if (base.quantity !== 1 || (plan === "starter" ? otherItems.length !== 0 :
        !extra || otherItems.length !== 1 || otherItems[0].price.id !== extra)) {
      throw Error("Invalid subscription item combination");
    }
    if (!Number.isSafeInteger(base.current_period_start) || base.current_period_start <= 0) {
      throw Error("Invalid subscription period");
    }
    patch.plan = plan;
    patch.current_period_start = new Date(base.current_period_start * 1000).toISOString();
  } else if (shop.stripe_subscription_id !== sub.id) {
    // A terminal event cannot establish a new subscription link by itself.
    return;
  }
  let q = db.from("companies").update(patch)
    .eq("id", companyId).eq("stripe_customer_id", customerId).eq("is_demo", false)
    .eq("stripe_sync_revision", shop.stripe_sync_revision);
  q = shop.stripe_subscription_id ? q.eq("stripe_subscription_id", shop.stripe_subscription_id)
    : q.is("stripe_subscription_id", null);
  const { data: updated, error } = await q.select("id").maybeSingle();
  if (error || !updated) throw Error("Subscription sync contention or persistence failure");
}
