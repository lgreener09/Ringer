import { supabaseAdmin } from "@/lib/supabase/admin";
import { sendAlertCheck } from "@/lib/founder-email";

// Only the authenticated production cron runs this. Never retry an ambiguous send.
export async function checkAlertChannel() {
  if (process.env.VERCEL_ENV !== "production") return;
  const db = supabaseAdmin();
  const now = new Date().toISOString();
  const tick = await db.from("notification_self_test").update({ last_tick: now })
    .eq("id", true).select("id,state,requested_at").single();
  if (tick.error || tick.data?.id !== true || typeof tick.data.state !== "string" || !tick.data.state.trim()) throw Error("Heartbeat unavailable");
  if (tick.data.state !== "requested") return;
  const requested = tick.data.requested_at;
  if (typeof requested !== "string" || !Number.isFinite(Date.parse(requested)) ||
      Date.parse(requested) > Date.parse(now)) throw Error("Check request invalid");
  if (Date.parse(now) - Date.parse(requested) > 15 * 60_000) return;
  const claim = await db.from("notification_self_test").update({ state: "sending" })
    .eq("id", true).eq("state", "requested")
    .eq("requested_at", requested).select("id").maybeSingle();
  if (claim.error) throw Error("Check unavailable");
  if (!claim.data) return;
  if (claim.data.id !== true) throw Error("Check unavailable");
  let state = "accepted";
  try { await sendAlertCheck(); } catch { state = "failed"; }
  const saved = await db.from("notification_self_test")
    .update({ state, checked_at: new Date().toISOString() })
    .eq("id", true).eq("state", "sending").eq("requested_at", requested).select("id").single();
  if (saved.error || saved.data?.id !== true || state === "failed") throw Error("Check needs review");
}
