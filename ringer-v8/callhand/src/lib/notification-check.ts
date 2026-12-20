import { supabaseAdmin } from "@/lib/supabase/admin";
import { sendAlertCheck } from "@/lib/founder-email";

// Only the authenticated production cron runs this. Never retry an ambiguous send.
export async function checkAlertChannel() {
  if (process.env.VERCEL_ENV !== "production") return;
  const db = supabaseAdmin();
  const now = new Date().toISOString();
  const tick = await db.from("notification_self_test").update({ last_tick: now })
    .eq("id", true).select("state").single();
  if (tick.error) throw Error("Heartbeat unavailable");
  if (tick.data.state !== "requested") return;
  const claim = await db.from("notification_self_test").update({ state: "sending" })
    .eq("id", true).eq("state", "requested")
    .gte("requested_at", new Date(Date.now() - 15 * 60_000).toISOString()).select("id").maybeSingle();
  if (claim.error) throw Error("Check unavailable");
  if (!claim.data) return;
  let state = "accepted";
  try { await sendAlertCheck(); } catch { state = "failed"; }
  const saved = await db.from("notification_self_test")
    .update({ state, checked_at: new Date().toISOString() })
    .eq("id", true).eq("state", "sending").select("id").single();
  if (saved.error || state === "failed") throw Error("Check needs review");
}
