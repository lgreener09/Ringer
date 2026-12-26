import twilio from "twilio";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { canTransitionSms, type SmsDeliveryStatus } from "@/lib/sms-delivery-state";
import { mapTwilioSmsStatus, isStaleSmsCallback } from "@/lib/twilio-sms-status";

/**
 * Draft Twilio SMS delivery callback. Sender wiring is sandbox-gated.
 * Uses a configured canonical public URL, not attacker-controlled Host headers.
 */
export async function POST(req: Request) {
  if (process.env.RINGER_TRACKED_CUSTOMER_SMS !== "sandbox-only" ||
      process.env.RINGER_DEPLOYMENT_ENV !== "sandbox" ||
      process.env.VERCEL_ENV === "production") {
    return NextResponse.json({ error: "disabled" }, { status: 503 });
  }
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const base = process.env.TWILIO_SMS_STATUS_CALLBACK_URL;
  const signature = req.headers.get("x-twilio-signature");
  if (!authToken || !base || !signature) {
    return NextResponse.json({ error: "not configured" }, { status: 503 });
  }
  const contentType = req.headers.get("content-type") ?? "";
  if (contentType.split(";")[0].trim().toLowerCase() !== "application/x-www-form-urlencoded") {
    return NextResponse.json({ error: "invalid content type" }, { status: 415 });
  }
  const declaredLength = Number(req.headers.get("content-length") ?? 0);
  if (declaredLength > 8192) return NextResponse.json({ error: "payload too large" }, { status: 413 });
  // Enforce the byte limit as chunks arrive, including chunked requests.
  // Checking string length after req.text() would already allocate the whole body.
  const reader = req.body?.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let raw = "";
  try {
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 8192) {
          await reader.cancel().catch(() => {});
          return NextResponse.json({ error: "payload too large" }, { status: 413 });
        }
        raw += decoder.decode(value, { stream: true });
      }
      raw += decoder.decode();
    }
  } catch {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  } finally {
    reader?.releaseLock();
  }
  const params = new URLSearchParams(raw);
  const fields: Record<string, string> = Object.create(null);
  for (const [key, value] of params) {
    if (Object.prototype.hasOwnProperty.call(fields, key)) {
      return NextResponse.json({ error: "duplicate field" }, { status: 400 });
    }
    fields[key] = value;
  }
  if (!twilio.validateRequest(authToken, signature, base, fields)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 403 });
  }
  const sid = fields.MessageSid;
  const next = mapTwilioSmsStatus(fields.MessageStatus ?? "");
  if (!sid || !/^SM[a-f0-9]{32}$/i.test(sid) || !next) {
    return NextResponse.json({ error: "invalid status" }, { status: 400 });
  }
  const db = supabaseAdmin();
  const { data: row, error } = await db.from("customer_texts")
    .select("id,send_state,provider_sid").eq("provider_sid", sid).maybeSingle();
  if (error) return NextResponse.json({ error: "lookup failed" }, { status: 503 });
  if (!row) {
    // A signed callback can race ahead of the sender's provider SID update.
    // Store it durably for the sender/reconciler instead of dropping it.
    const { data: recorded, error: inboxError } = await db.rpc("record_customer_sms_callback", {
      p_sid: sid, p_status: next, p_error: fields.ErrorCode ?? null,
    });
    if (inboxError || recorded !== true) return NextResponse.json({ error: "inbox unavailable" }, { status: 503 });
    return NextResponse.json({ ok: true, deferred: true });
  }
  const from = row.send_state as SmsDeliveryStatus;
  if (from === next || isStaleSmsCallback(from, next)) return NextResponse.json({ ok: true });
  if (!canTransitionSms(from, next)) {
    return NextResponse.json({ error: "invalid transition" }, { status: 409 });
  }
  const { data: updated, error: updateError } = await db.rpc("transition_customer_sms", {
    p_id: row.id, p_from: from, p_to: next, p_sid: sid,
    p_error_code: fields.ErrorCode ?? null,
  });
  if (updateError) return NextResponse.json({ error: "update failed" }, { status: 503 });
  if (updated !== true) return NextResponse.json({ error: "concurrent transition" }, { status: 409 });
  return NextResponse.json({ ok: true });
}
