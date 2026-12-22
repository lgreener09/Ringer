import nodemailer from "nodemailer";
import { env } from "@/lib/env";

let transport: ReturnType<typeof nodemailer.createTransport> | null = null;

/** SMTP through Namecheap Private Email (liam@getringer.ca). Used for alerts to you, not customer mail. */
function smtp() {
  if (!transport) {
    transport = nodemailer.createTransport({
      connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10000,
      host: process.env.SMTP_HOST || "mail.privateemail.com",
      port: Number(process.env.SMTP_PORT || 465),
      secure: true,
      auth: { user: env("SMTP_USER"), pass: env("SMTP_PASS") },
    });
  }
  return transport;
}

/** Email an alert to you. Never throws: a failed email must not break the form. */
export async function sendFounderEmail(to: string, subject: string, text: string, replyTo?: string): Promise<void> {
  if (!to) return;
  try {
    await smtp().sendMail({
      from: `Ringer <${env("SMTP_USER")}>`,
      to,
      subject,
      text,
      replyTo,
    });
  } catch {
    console.error("Founder email failed");
  }
}

// Propagate failures to the worker so a rejected email remains actionable.
async function sendAlert(jobId: string | null) {
  const to = env("EMERGENCY_ALERT_EMAIL").trim();
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(to)) throw Error("Invalid alert destination");
  const result = await smtp().sendMail({
    from: `Ringer <${env("SMTP_USER")}>`, to,
    subject: jobId === null ? "RINGER alert delivery test" : "Urgent RINGER emergency alert needs manual follow-up",
    text: jobId === null ? "This is a test of RINGER’s emergency email channel. No customer job was created. No action is required." : `Crew SMS delivery could not be confirmed for job ${jobId}. Check the current job and contact the on-call shop immediately. Verify dispatch directly.`,
  });
  const accepted: unknown = result?.accepted;
  const rejected: unknown = result?.rejected;
  const matches = (list: unknown) => Array.isArray(list) && list.length === 1 &&
    typeof list[0] === "string" && list[0].toLowerCase() === to.toLowerCase();
  if (matches(accepted) && Array.isArray(rejected) && !rejected.length) return;
  if (matches(rejected) && Array.isArray(accepted) && !accepted.length) throw Error("Escalation rejected");
  // SMTP may have accepted the message. Do not automatically send a second copy.
  throw Object.assign(Error("Check alert receipt manually"), { name: "UnconfirmedAlertReceipt" });
}

export function escalateEmergency(jobId: string) { return sendAlert(jobId); }
export function sendAlertCheck() { return sendAlert(null); }
