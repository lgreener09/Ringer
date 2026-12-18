import { supabaseAdmin } from "@/lib/supabase/admin";
import { submitSms, smsConfigured } from "@/lib/notify";
import { formatLocal } from "@/lib/scheduling";
import { getPlan } from "@/lib/plans";

/**
 * Texts to homeowners. These are service messages about a job the customer
 * asked for, not marketing. Every first text to a number says how to opt out;
 * Twilio handles STOP replies automatically for Canadian long codes.
 */

export type CustomerTextKind = "confirmation" | "reminder" | "on_the_way" | "review_request" | "missed_call" | "emergency_ack";

export interface TextCompany {
  id: string;
  name: string;
  plan: string;
  timezone: string;
  trade_pack: string;
  ai_phone_number: string | null;
  is_demo?: boolean;
  text_confirmations?: boolean | null;
  text_reminders?: boolean | null;
  text_on_the_way?: boolean | null;
  text_review_requests?: boolean | null;
  google_review_url?: string | null;
  missed_call_textback?: boolean | null;
}

export interface TextJob {
  id: string;
  scheduled_start: string | null;
  address: string | null;
  customerName: string | null;
  customerPhone: string | null;
  workerName?: string | null;
}

function enabled(c: TextCompany, kind: CustomerTextKind): boolean {
  const plan = getPlan(c.plan).features;
  switch (kind) {
    case "missed_call":
      return plan.missedCallTextBack && c.missed_call_textback !== false;
    case "confirmation":
    case "emergency_ack":
      return plan.customerTexts && c.text_confirmations !== false;
    case "reminder":
      return plan.customerTexts && c.text_reminders !== false;
    case "on_the_way":
      return plan.customerTexts && c.text_on_the_way !== false;
    case "review_request":
      return plan.customerTexts && !!c.text_review_requests && isSafeUrl(c.google_review_url);
  }
}

export function isSafeUrl(u: string | null | undefined): boolean {
  if (!u) return false;
  try {
    const url = new URL(u);
    return url.protocol === "https:";
  } catch {
    return false;
  }
}

function firstName(n: string | null | undefined) {
  const f = (n ?? "").trim().split(/\s+/)[0];
  return f ? ` ${f}` : "";
}

/** The message text for each kind. Kept short: one SMS segment where possible. */
export function textBody(c: TextCompany, kind: CustomerTextKind, job?: TextJob, firstToNumber = false): string {
  const hi = `Hi${firstName(job?.customerName)},`;
  const when = job?.scheduled_start ? formatLocal(job.scheduled_start, c.timezone) : "";
  const optOut = firstToNumber ? " Reply STOP to opt out." : "";
  switch (kind) {
    case "confirmation":
      return `${hi} you're booked with ${c.name} for ${when}${job?.address ? ` at ${job.address}` : ""}. To change it, just call us.${optOut}`;
    case "emergency_ack":
      return `${hi} this is ${c.name}. We've recorded your emergency request. Dispatch and arrival time are unconfirmed.${optOut}`;
    case "reminder":
      return `${hi} reminder from ${c.name}: we'll see you ${when}. To change it, just call us.${optOut}`;
    case "on_the_way":
      return `${hi} ${job?.workerName ? `${job.workerName} from ` : ""}${c.name} is on the way now.${optOut}`;
    case "review_request":
      return `${hi} thanks for choosing ${c.name}. If you have a minute, a quick Google review helps us a lot: ${c.google_review_url}${optOut}`;
    case "missed_call":
      return `Sorry we got cut off. This is ${c.name}. Call us back anytime and we'll pick up${c.ai_phone_number ? ` at ${c.ai_phone_number}` : ""}.${optOut}`;
  }
}

/**
 * Send one customer text if the shop's plan and settings allow it and it hasn't
 * been sent already. Returns true if a text went out.
 */
export async function sendCustomerText(c: TextCompany, kind: CustomerTextKind, job: TextJob | null, toOverride?: string): Promise<boolean> {
  if (c.is_demo || !smsConfigured()) return false;
  if (!enabled(c, kind)) return false;
  const to = toOverride ?? job?.customerPhone;
  if (!to) return false;
  if ((kind === "confirmation" || kind === "reminder") && !job?.scheduled_start) return false;

  const db = supabaseAdmin();

  // Missed-call text-back: at most one per number per 24 hours.
  if (kind === "missed_call") {
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const { count, error } = await db
      .from("customer_texts")
      .select("id", { count: "exact", head: true })
      .eq("company_id", c.id)
      .neq("send_state", "failed").eq("to_number", to)
      .gte("created_at", since);
    if (error || (count ?? 0) > 0) return false;
  }

  // Has this number had a text from this shop before? If not, include the opt-out line.
  const { count: prior } = await db
    .from("customer_texts")
    .select("id", { count: "exact", head: true })
    .eq("company_id", c.id)
    .neq("send_state", "failed").eq("to_number", to);
  const body = textBody(c, kind, job ?? undefined, (prior ?? 0) === 0);

  // Insert first: the unique index stops duplicates even if two requests race.
  const aboutStart = kind === "confirmation" || kind === "reminder" ? job?.scheduled_start ?? null : null;
  const attempt = { company_id: c.id, job_id: job?.id ?? null, to_number: to,
    kind, about_start: aboutStart, body, send_state: "pending" };
  const claim = await db.from("customer_texts").insert(attempt).select("id").single();
  let id = claim.data?.id;
  if (claim.error?.code === "23505" && job) {
    // Only one competing retry can change failed to pending for this exact visit.
    let retry = db.from("customer_texts")
      .update({ send_state: "pending", provider_sid: null, body, created_at: new Date().toISOString() })
      .eq("company_id", c.id).eq("job_id", job.id).eq("kind", kind)
      .eq("to_number", to).eq("send_state", "failed");
    retry = aboutStart ? retry.eq("about_start", aboutStart) : retry.is("about_start", null);
    const reclaimed = await retry.select("id").maybeSingle();
    id = reclaimed.data?.id;
  }
  if (!id) return false;

  const receipt = await submitSms(to, body);
  const state = receipt.state === "unconfigured" ? "failed" : receipt.state;
  const saved = await db.from("customer_texts").update({ send_state: state, provider_sid: receipt.sid ?? null })
    .eq("company_id", c.id).eq("id", id).eq("send_state", "pending").select("id").single();
  if (saved.error) console.error("Check SMS receipt for attempt", id);
  return state === "accepted";
}
