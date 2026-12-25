import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** Sandbox-only, read/update reconciliation. Never creates or retries an SMS. */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (process.env.RINGER_TRACKED_CUSTOMER_SMS !== "sandbox-only" ||
      process.env.RINGER_DEPLOYMENT_ENV !== "sandbox" ||
      process.env.RINGER_SMS_RECONCILE_CRON !== "enabled" ||
      process.env.VERCEL_ENV === "production") {
    return NextResponse.json({ error: "disabled" }, { status: 503 });
  }
  try {
    const { data, error } = await supabaseAdmin().rpc("reconcile_customer_sms_inbox", { p_limit: 50 });
    if (error || !Array.isArray(data) || data.length !== 1) {
      return NextResponse.json({ error: "reconciliation unavailable" }, { status: 503 });
    }
    const result = data[0] as { processed: number; unmatched: number };
    if (!Number.isSafeInteger(result.processed) || result.processed < 0 ||
        !Number.isSafeInteger(result.unmatched) || result.unmatched < 0) {
      return NextResponse.json({ error: "invalid reconciliation result" }, { status: 503 });
    }
    if (result.unmatched > 0) {
      console.warn("SMS reconciliation has unmatched callbacks", { count: result.unmatched });
    }
    return NextResponse.json({ processed: result.processed, unmatched: result.unmatched });
  } catch {
    console.error("SMS reconciliation cron failed");
    return NextResponse.json({ error: "reconciliation unavailable" }, { status: 503 });
  }
}
