import { supabaseAdmin } from "@/lib/supabase/admin";
import { jobCardText, sendSms, type JobCard } from "@/lib/notify";

export async function queueDispatch(companyId: string, job: JobCard, kind: "dispatch" | "owner", to: string | null | undefined, body?: string) {
  const db = supabaseAdmin();
  const { error } = await db.from("notification_outbox").upsert({
    company_id: companyId, job_id: job.id, kind, to_number: to || null,
    body: body ?? jobCardText(job), status: "pending",
  }, { onConflict: "job_id,kind", ignoreDuplicates: true });
  if (error) throw error;
}

export async function processNotificationOutbox(limit = 25) {
  const db = supabaseAdmin();
  const { data, error } = await db.rpc("claim_notification_outbox", { p_limit: limit });
  if (error) throw error;
  let accepted = 0, retried = 0, exhausted = 0;
  for (const item of data ?? []) {
    // A provider-accepted SMS is not a handset delivery confirmation.
    // Catch unexpected provider exceptions so one bad item cannot strand the batch.
    let outcome: "accepted" | "failed" | "unconfigured" = "failed";
    try { outcome = item.to_number ? await sendSms(item.to_number, item.body) : "failed"; }
    catch { console.error("Notification provider threw unexpectedly", { jobId: item.job_id, kind: item.kind }); }
    const done = outcome === "accepted";
    const stop = !done && item.attempts >= 5;
    const next = new Date(Date.now() + Math.min(60, 2 ** item.attempts) * 60_000).toISOString();
    const { error: updateError } = await db.from("notification_outbox").update({
      status: done ? "accepted" : stop ? "exhausted" : "pending",
      next_attempt_at: next, claimed_at: null,
      last_error: done ? null : outcome === "unconfigured" ? "sms_unconfigured" : "sms_not_accepted",
    }).eq("id", item.id).eq("status", "sending").eq("attempts", item.attempts);
    if (updateError) { console.error("Outbox state update failed", { id: item.id }); continue; }
    if (done) accepted++; else if (stop) { exhausted++; console.error("ACTION REQUIRED: notification exhausted; manually contact crew/owner", { jobId: item.job_id, kind: item.kind, companyId: item.company_id }); } else retried++;
  }
  return { accepted, retried, exhausted };
}
