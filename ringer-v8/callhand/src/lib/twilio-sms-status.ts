import type { SmsDeliveryStatus } from "./sms-delivery-state";

/** Normalize Twilio delivery callback status without assuming that 'sent' means delivered. */
export function mapTwilioSmsStatus(status: string): SmsDeliveryStatus | null {
  switch (status.toLowerCase()) {
    case "queued":
    case "accepted":
    case "sending":
    case "sent":
      return "accepted";
    case "delivered":
      return "delivered";
    case "failed":
    case "undelivered":
    case "canceled":
      return "failed";
    default:
      return null;
  }
}

/** Only a verified, SID-matched callback may update a tracked message. */
export function isMatchingSmsCallback(
  expectedSid: string | null,
  callbackSid: string | null,
  signatureVerified: boolean,
): boolean {
  return signatureVerified && !!expectedSid && expectedSid === callbackSid;
}

/** A late nonterminal provider event must never reverse a terminal outcome. */
export function isStaleSmsCallback(current: SmsDeliveryStatus, incoming: SmsDeliveryStatus): boolean {
  return (current === "delivered" || current === "failed" || current === "cancelled") &&
    (incoming === "accepted" || incoming === current);
}
