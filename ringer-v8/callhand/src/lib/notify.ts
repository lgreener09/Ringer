import twilio from "twilio";
import { env, APP_NAME } from "@/lib/env";
import { formatLocal } from "@/lib/scheduling";

let client: ReturnType<typeof twilio> | null = null;
function tw() {
  if (!client) client = twilio(env("TWILIO_ACCOUNT_SID"), env("TWILIO_AUTH_TOKEN"), { timeout: 5000 });
  return client;
}

export function smsConfigured() {
  return Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_SMS_FROM);
}

export async function sendSms(to: string, body: string): Promise<"accepted" | "failed" | "unconfigured"> {
  if (!to) return "failed";
  if (!smsConfigured()) return "unconfigured";
  try {
    const message = await tw().messages.create({ from: env("TWILIO_SMS_FROM"), to, body });
    return ["failed", "undelivered", "canceled"].includes(message.status) ? "failed" : "accepted";
  } catch (err) {
    // A failed text must never break call handling; log and move on.
    console.error("SMS request failed", (err as { code?: number } | null)?.code);
    return "failed";
  }
}

export function mapsLink(address: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
}

export interface JobCard {
  id: string;
  urgency: "emergency" | "urgent" | "routine";
  jobTypeLabel: string;
  summary: string;
  customerName: string | null;
  customerPhone: string | null;
  address: string | null;
  scheduledStart: string | null;
  timezone: string;
  source: "call" | "email" | "manual";
}

/** The text a worker gets on their phone. Kept short enough to read at a glance in a truck. */
export function jobCardText(job: JobCard): string {
  const head =
    job.urgency === "emergency" ? "🚨 EMERGENCY JOB" : job.urgency === "urgent" ? "⚠️ URGENT JOB" : "🔧 New job";
  const lines = [
    `${head}: ${job.jobTypeLabel}`,
    job.scheduledStart ? `When: ${formatLocal(job.scheduledStart, job.timezone)}` : "When: ASAP, call customer",
    job.customerName ? `Customer: ${job.customerName}` : null,
    job.customerPhone ? `Phone: ${job.customerPhone}` : null,
    job.address ? `Address: ${job.address}` : null,
    job.address ? `Map: ${mapsLink(job.address)}` : null,
    `Details: ${job.summary}`,
    `Via ${job.source}${process.env.NEXT_PUBLIC_APP_URL ? ` · ${process.env.NEXT_PUBLIC_APP_URL}/dashboard/jobs/${job.id}` : ""}`,
  ];
  return lines.filter(Boolean).join("\n");
}

export async function sendJobCard(to: string | null | undefined, job: JobCard) {
  return sendSms(to ?? "", jobCardText(job));
}

export async function sendOwnerSummary(to: string | null | undefined, text: string) {
  if (!to) return;
  await sendSms(to, `${APP_NAME}: ${text}`.slice(0, 1500));
}

// Outbox reads the original SID on subsequent runs. A network error during
// creation has an indeterminate outcome, so let the worker escalate it.
export async function trackedSms(to: string, body: string, sid: string | null, statusCallback?: string) {
  if (sid) return tw().messages(sid).fetch();
  return tw().messages.create({ from: env("TWILIO_SMS_FROM"), to, body, ...(statusCallback ? { statusCallback } : {}) });
}
