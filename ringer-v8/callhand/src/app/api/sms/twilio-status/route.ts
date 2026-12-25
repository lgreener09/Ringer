import twilio from "twilio";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { canTransitionSms, type SmsDeliveryStatus } from "@/lib/sms-delivery-state";
import { mapTwilioSmsStatus } from "@/lib/twilio-sms-status";

/**
 * Draft Twilio SMS delivery callback. Sender wiring is sandbox-gated.
 * Uses a configured canonical public URL, not attacker-controlled Host headers.
 */
export async function POST(req: Request) {
  if (process.env.RINGER_TRACKED_CUSTOMER_SMS !== "sandbox-only" ||
      process.env.RINGER_DEPLOYMENT_ENV !== "sandbox") {
    return NextResponse.json({ error: "disabled" }, { status: 503 });
  }
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const base = process.env.TWILIO_SMS_STATUS_CALLBACK_URL;
  const signature = req.headers.get("x-twilio-signature");
  if (!authToken || !base || !signature) {
    return NextResponse.json({ error: "not configured" }, { status: 503 });
  }
  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/x-www-form-urlencoded")) {
    return NextResponse.json({ error: "invalid content type" }, { status: 415 });
  }
  const raw = await req.text();
  if (raw.length > 8192) return NextResponse.json({ error: "payload too large" }, { status: 413 });
  const params = new URLSearchParams(raw);
  const fields: Record<string, string> = {};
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
  if (!row) return NextResponse.json({ error: "message not registered" }, { status: 409 });
  const from = row.send_state as SmsDeliveryStatus;
  if (from === next) return NextResponse.json({ ok: true });
  if (!canTransitionSms(from, next)) {
    return NextResponse.json({ error: "invalid transition" }, { status: 409 });
  }
  const { data: updated, error: updateError } = await db.from("customer_texts")
    .update({
      send_state: next,
      ...(next === "delivered" || next === "failed"
        ? { resolved_at: new Date().toISOString() } : {}),
      ...(fields.ErrorCode ? { last_error_code: fields.ErrorCode.slice(0, 32) } : {}),
    })
    .eq("id", row.id).eq("provider_sid", sid).eq("send_state", from)
    .select("id").maybeSingle();
  if (updateError) return NextResponse.json({ error: "update failed" }, { status: 503 });
  if (!updated) return NextResponse.json({ error: "concurrent transition" }, { status: 409 });
  return NextResponse.json({ ok: true });
}
