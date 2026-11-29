import { env } from "@/lib/env";

/**
 * Outbound email via Postmark. Replies go out from <slug>@EMAIL_FROM_DOMAIN with
 * the shop's name as display name, and Reply-To set to the shop's inbound
 * address so the customer's answer comes back into the same thread.
 * Using our own domain avoids needing restricted Gmail scopes (and Google's paid security audit).
 */
export async function sendEmail(opts: {
  fromName: string;
  fromLocal: string;
  to: string;
  replyTo: string;
  subject: string;
  body: string;
  inReplyTo?: string | null;
}): Promise<string | null> {
  const headers = opts.inReplyTo
    ? [
        { Name: "In-Reply-To", Value: opts.inReplyTo },
        { Name: "References", Value: opts.inReplyTo },
      ]
    : [];
  const res = await fetch("https://api.postmarkapp.com/email", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-Postmark-Server-Token": env("POSTMARK_SERVER_TOKEN"),
    },
    body: JSON.stringify({
      From: `${opts.fromName} <${opts.fromLocal}@${env("EMAIL_FROM_DOMAIN")}>`,
      To: opts.to,
      ReplyTo: opts.replyTo,
      Subject: opts.subject,
      TextBody: opts.body,
      Headers: headers,
      MessageStream: "outbound",
    }),
  });
  if (!res.ok) {
    console.error("Postmark send failed", res.status, await res.text());
    return null;
  }
  const data = (await res.json()) as { MessageID?: string };
  return data.MessageID ?? null;
}

export function inboundAddress(slug: string): string {
  return `jobs+${slug}@${env("INBOUND_EMAIL_DOMAIN")}`;
}

/** Pull the company slug out of jobs+<slug>@domain. */
export function slugFromRecipient(address: string): string | null {
  const local = address.split("@")[0]?.toLowerCase() ?? "";
  const m = local.match(/^jobs\+([a-z0-9-]+)$/);
  return m ? m[1] : null;
}
