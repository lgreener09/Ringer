import twilio from "twilio";
import { env, APP_NAME } from "@/lib/env";
import { formatLocal } from "@/lib/scheduling";

let client: ReturnType<typeof twilio> | null = null;
function tw() {
  if (!client) client = twilio(env("TWILIO_ACCOUNT_SID"), env("TWILIO_AUTH_TOKEN"));
  return client;
}

export async function sendSms(to: string, body: string): Promise<void> {
  if (!to) return;
  try {
    await tw().messages.create({ from: env("TWILIO_SMS_FROM"), to, body });
  } catch (err) {
    // A failed text must never break call handling; log and move on.
    console.error("SMS failed", to, err);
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
    `Via ${job.source} · ${process.env.NEXT_PUBLIC_APP_URL ?? ""}/dashboard/jobs/${job.id}`,
  ];
  return lines.filter(Boolean).join("\n");
}

export async function sendJobCard(to: string | null | undefined, job: JobCard) {
  if (!to) return;
  await sendSms(to, jobCardText(job));
}

export async function sendOwnerSummary(to: string | null | undefined, text: string) {
  if (!to) return;
  await sendSms(to, `${APP_NAME}: ${text}`.slice(0, 1500));
}
