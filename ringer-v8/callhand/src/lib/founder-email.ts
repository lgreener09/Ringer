import nodemailer from "nodemailer";
import { env } from "@/lib/env";

let transport: ReturnType<typeof nodemailer.createTransport> | null = null;

/** SMTP through Namecheap Private Email (liam@getringer.ca). Used for alerts to you, not customer mail. */
function smtp() {
  if (!transport) {
    transport = nodemailer.createTransport({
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
  } catch (err) {
    console.error("Founder email failed", to, err);
  }
}
