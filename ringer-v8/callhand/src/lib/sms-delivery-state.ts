/**
 * Pure state transition rules for a future tracked customer-SMS outbox.
 * Not connected to production sends until the database migration and
 * signed Twilio status callback are implemented and reviewed.
 */
export type SmsDeliveryStatus =
  | "pending"
  | "sending"
  | "accepted"
  | "delivered"
  | "failed"
  | "unknown"
  | "cancelled";

const allowed: Readonly<Record<SmsDeliveryStatus, readonly SmsDeliveryStatus[]>> = {
  pending: ["sending", "cancelled"],
  sending: ["accepted", "delivered", "failed", "unknown"],
  accepted: ["delivered", "failed", "unknown"],
  delivered: [],
  failed: [],
  unknown: ["accepted", "delivered", "failed", "cancelled"],
  cancelled: [],
};

/** Reject out-of-order and duplicate transitions; terminal states are immutable. */
export function canTransitionSms(from: SmsDeliveryStatus, to: SmsDeliveryStatus): boolean {
  return allowed[from].includes(to);
}

/** Never resend a message with an ambiguous Twilio submission outcome. */
export function canAutoRetrySms(status: SmsDeliveryStatus): boolean {
  return status === "pending";
}

/** A SID is needed to reconcile a provider-accepted submission. */
export function requiresSmsReconciliation(status: SmsDeliveryStatus): boolean {
  return status === "unknown";
}
