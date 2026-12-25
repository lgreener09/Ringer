import { supabaseAdmin } from "@/lib/supabase/admin";
import { trackedSms, smsConfigured } from "@/lib/notify";

/**
 * Sandbox-stage tracked SMS sender. Must not be invoked by production routes
 * until matching schema and claim RPC have been deployed and verified.
 * The database row must already exist in 'pending' state.
 */
export async function sendTrackedCustomerSms(id: string): Promise<"accepted" | "delivered" | "failed" | "unknown" | "skipped"> {
  // Defense in depth: direct callers must not bypass the sandbox gate.
  if (process.env.RINGER_TRACKED_CUSTOMER_SMS !== "sandbox-only" ||
      process.env.RINGER_DEPLOYMENT_ENV !== "sandbox" ||
      process.env.VERCEL_ENV === "production") return "skipped";
  if (!smsConfigured()) return "skipped";
  const callbackUrl = process.env.TWILIO_SMS_STATUS_CALLBACK_URL;
  if (!callbackUrl) return "skipped";
  try {
    const parsed = new URL(callbackUrl);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash ||
        parsed.pathname !== "/api/sms/twilio-status") return "skipped";
  } catch { return "skipped"; }
  const db = supabaseAdmin();
  const claimToken = crypto.randomUUID();
  const { data: claimed, error: claimError } = await db.rpc("claim_customer_sms", {
    p_id: id,
    p_token: claimToken,
  });
  if (claimError || claimed !== true) return "skipped";

  // Claim first; any crash or uncertainty must not permit a duplicate send.
  const { data: row, error: readError } = await db
    .from("customer_texts")
    .select("id,to_number,body,send_state,claim_token")
    .eq("id", id)
    .eq("claim_token", claimToken)
    .single();

  if (readError || !row || row.send_state !== "sending") {
    // Cannot safely infer whether another process made an attempt.
    return "unknown";
  }

  let status: "accepted" | "failed" | "unknown" = "unknown";
  let sid: string | null = null;
  let errorCode: string | null = null;
  try {
    const result = await trackedSms(row.to_number, row.body, null, callbackUrl);
    sid = result.sid && /^SM[a-f0-9]{32}$/i.test(result.sid) ? result.sid : null;
    status = ["failed", "undelivered", "canceled"].includes(result.status)
      ? "failed" : sid && /^SM[a-f0-9]{32}$/i.test(sid) ? "accepted" : "unknown";
    errorCode = result.errorCode == null ? null : String(result.errorCode);
  } catch (error) {
    // Network timeouts may occur after provider acceptance. Never auto-retry.
    errorCode = String((error as { code?: string | number } | null)?.code ?? "submission_uncertain");
  }

  const { data: updated, error: updateError } = await db.from("customer_texts")
    .update({
      send_state: status,
      provider_sid: sid,
      last_error_code: errorCode,
      resolved_at: status === "failed" ? new Date().toISOString() : null,
    })
    .eq("id", id)
    .eq("claim_token", claimToken)
    .eq("send_state", "sending")
    .select("id")
    .maybeSingle();

  if (updateError || !updated) {
    // Twilio may have accepted this message even if persistence failed.
    return "unknown";
  }
  // A Twilio callback may have arrived before provider_sid was persisted.
  // Re-read provider status once after persistence to close that timing gap.
  // This is a read-only provider fetch, never a second SMS creation.
  if (sid && status === "accepted") {
    try {
      // First consume any signed callback saved before provider_sid existed.
      const { data: early, error: earlyError } = await db.from("customer_sms_callback_inbox")
        .select("provider_status,error_code").eq("provider_sid", sid).maybeSingle();
      if (earlyError) return "unknown";
      if (early && (early.provider_status === "delivered" || early.provider_status === "failed")) {
        const { data: transitioned, error: transitionError } = await db.rpc("transition_customer_sms", {
          p_id: id, p_from: "accepted", p_to: early.provider_status, p_sid: sid,
          p_error_code: early.error_code,
        });
        if (transitionError || transitioned !== true) return "unknown";
        return early.provider_status;
      }
      // A read-only provider fetch covers callbacks racing the inbox lookup.
      const observed = await trackedSms(row.to_number, row.body, sid);
      const observedStatus = observed.status === "delivered" ? "delivered"
        : ["failed", "undelivered", "canceled"].includes(observed.status) ? "failed"
        : null;
      if (observedStatus) {
        const { data: transitioned, error: reconcileError } = await db.rpc("transition_customer_sms", {
          p_id: id, p_from: "accepted", p_to: observedStatus, p_sid: sid,
          p_error_code: observed.errorCode == null ? null : String(observed.errorCode),
        });
        if (reconcileError) return "unknown";
        if (transitioned === true) return observedStatus;
        // A concurrent signed callback may already have advanced the state.
        return "unknown";
      }
    } catch {
      // A failed read must never trigger another provider submission.
      return "unknown";
    }
  }
  return status;
}
