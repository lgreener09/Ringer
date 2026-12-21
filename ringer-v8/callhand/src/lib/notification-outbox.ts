import { supabaseAdmin } from "@/lib/supabase/admin";
import { jobCardText, smsConfigured, trackedSms } from "@/lib/notify";
import { getJobType, getTradePack } from "@/lib/trade-packs";
import { getPlan } from "@/lib/plans";
import { escalateEmergency } from "@/lib/founder-email";

type Alert = {
  id: string; company_id: string; job_id: string; lease: string;
  kind: "owner" | "dispatch" | "escalation"; attempts: number;
  created_at: string; sid: string | null; emergency: boolean;
};

function retry(item: Alert, reason: string) {
  return { status: item.attempts >= 5 ? "exhausted" : "pending",
    last_error: reason, sid: null, delay: 60 * 2 ** (item.attempts - 1) };
}

async function deliver(item: Alert) {
  const age = Date.now() - Date.parse(item.created_at);
  const unknown = { status: "unknown", last_error: "verify_manually", sid: item.sid, delay: 0 };
  const skipped = { ...unknown, status: "skipped", last_error: null };
  let to = "", body = "";
  if (!item.sid) {
    const db = supabaseAdmin();
    // Only retry reads here. A provider submission may already have succeeded.
    const lookup = await Promise.all([
      db.from("companies").select("is_demo,plan,timezone,trade_pack,oncall_phone,owner_phone")
        .eq("id", item.company_id).single(),
      db.from("jobs").select("status,urgency,source,summary,address,scheduled_start,job_type,customer:customers(company_id,name,phone),worker:workers(company_id,active,phone)")
        .eq("company_id", item.company_id).eq("id", item.job_id).single(),
    ]).catch(() => null);
    if (!lookup) return retry(item, "lookup_failed");
    const [shop, job] = lookup;
    if (shop.error || job.error || !shop.data || !job.data) return retry(item, "lookup_failed");
    const c = shop.data, j = job.data as unknown as {
      status: string; urgency: "emergency" | "urgent" | "routine"; source: "call" | "email" | "manual";
      summary: string; address: string | null; scheduled_start: string | null; job_type: string;
      customer: {company_id:string; name:string|null; phone:string|null} | null;
      worker: {company_id:string; active:boolean; phone:string|null} | null;
    };
    if (c.is_demo || ["done","cancelled"].includes(j.status)) return skipped;
    if (item.kind === "escalation") {
      if (j.urgency === "urgent" || j.urgency === "routine") return skipped;
      if (j.urgency !== "emergency" || !item.emergency) return retry(item, "lookup_failed");
      try {
        await escalateEmergency(item.job_id);
        return { ...skipped, status: "emailed" };
      } catch { return retry(item, "email_failed"); }
    }
    if (age > 30 * 60_000 || (j.customer && j.customer.company_id !== item.company_id)
        || (j.worker && j.worker.company_id !== item.company_id)) return unknown;
    const worker = j.worker?.active ? j.worker.phone : null;
    const owner = c.owner_phone?.trim(), oncall = c.oncall_phone?.trim();
    const primary = j.urgency === "emergency" || !getPlan(c.plan).features.jobCardsToCrew
      ? oncall || owner || worker : worker || oncall || owner;
    if (item.kind === "owner" && (!owner || owner === primary)) return skipped;
    to = item.kind === "owner" ? owner : primary;
    if (!smsConfigured()) return { ...unknown, status: "exhausted", last_error: "sms_disabled" };
    if (!to) return retry(item, "missing_destination");
    body = jobCardText({
      id: item.job_id, urgency: j.urgency, source: j.source, summary: j.summary,
      jobTypeLabel: getJobType(getTradePack(c.trade_pack), j.job_type).label,
      address: j.address, scheduledStart: j.scheduled_start, timezone: c.timezone,
      customerName: j.customer?.name ?? null, customerPhone: j.customer?.phone ?? null,
    });
  }
  try {
    const msg = await trackedSms(to, body, item.sid);
    if (!msg.sid || (item.sid && item.sid !== msg.sid)) return unknown;
    if (msg.status === "delivered") return { ...skipped, status: "delivered", sid: msg.sid };
    if (["failed","undelivered","canceled"].includes(msg.status)) {
      // Never repeat a blocked or filtered message. Retry only known temporary failures.
      if ([30001,30003].includes(Number(msg.errorCode))) return retry(item, msg.status);
      return { ...unknown, sid: msg.sid, status: "exhausted", last_error: msg.status };
    }
    return age >= 3600_000 ? { ...unknown, sid: msg.sid }
      : { ...skipped, status: "accepted", sid: msg.sid, delay: age < 120000 ? 60 : 300 };
  } catch (err) {
    if (item.sid) return age >= 3600_000 ? unknown :
      { ...unknown, status: "accepted", last_error: "poll_failed", delay: 60 };
    if ((err as {status?:number})?.status === 429) return retry(item, "rate_limited");
    return unknown;
  }
}

export async function processNotificationOutbox(limit = 25, company?: string, job?: string) {
  const db = supabaseAdmin();
  const totals: Record<string, number> = {};
  let incomplete = false;
  let escalations = 0;
  async function batch(size: number) {
    const { data, error } = await db.rpc("claim_notification_outbox", {
      p_limit: size, p_company: company ?? null, p_job: job ?? null,
    });
    if (error) throw error;
    const results = await Promise.allSettled((data as Alert[]).map(async item => {
      const { delay, ...patch } = await deliver(item);
      const saved = await db.from("notification_outbox").update({
        ...patch, lease: null, next_attempt_at: new Date(Date.now() + delay * 1000).toISOString(),
      }).eq("company_id", item.company_id).eq("id", item.id).eq("lease", item.lease)
        .eq("status", "sending").select("id").single();
      if (saved.error || saved.data?.id !== item.id) throw Error("Lost notification lease");
      totals[patch.status] = (totals[patch.status] ?? 0) + 1;
      // Mirror the database escalation trigger only after our lease update succeeded.
      if (item.emergency && item.kind === "dispatch" &&
          (["unknown", "exhausted", "pending"].includes(patch.status) ||
           (patch.status === "accepted" && Date.now() - Date.parse(item.created_at) >= 120_000))) {
        escalations++;
      }
      if (["unknown","exhausted"].includes(patch.status))
        console.error("Notification needs manual review", item.job_id, item.kind);
    }));
    if (results.some(r => r.status === "rejected")) incomplete = true;
  }
  await batch(limit);
  // One bounded follow-up, even if another row lost its lease. The database
  // orders emergency email first and enforces one escalation per job.
  if (escalations > 0) await batch(Math.min(escalations, 25));
  if (incomplete) throw Error("Notification processing incomplete");
  return totals;
}
