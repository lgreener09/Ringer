import { normalizedName, phoneKey, phoneVariants } from "@/lib/voice/identity";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getTradePack, getJobType, type Urgency } from "@/lib/trade-packs";
import { sendJobCard, sendOwnerSummary } from "@/lib/notify";
import { formatLocal } from "@/lib/scheduling";
import { getPlan } from "@/lib/plans";
import { sendCustomerText } from "@/lib/customer-texts";

export interface CompanyRow {
  id: string;
  name: string;
  slug: string;
  trade_pack: string;
  timezone: string;
  service_area: string | null;
  business_hours: Record<string, [string, string] | null>;
  ai_phone_number: string | null;
  owner_phone: string | null;
  oncall_phone: string | null;
  reply_from_name: string | null;
  plan: string;
  subscription_status: string | null;
  current_period_start: string;
  stripe_customer_id: string | null;
  is_demo: boolean;
  services_offered?: string | null;
  services_not_offered?: string | null;
  pricing_policy?: string | null;
  payment_methods?: string | null;
  warranty?: string | null;
  emergency_notes?: string | null;
  faq?: { q: string; a: string }[] | null;
  terms_version?: string | null;
  terms_accepted_at?: string | null;
  text_confirmations?: boolean | null;
  text_reminders?: boolean | null;
  text_on_the_way?: boolean | null;
  text_review_requests?: boolean | null;
  google_review_url?: string | null;
  missed_call_textback?: boolean | null;
  weekly_report?: boolean | null;
}

export interface Intake {
  voiceJobId?: string;
  manualJobId?: string;
  source: "call" | "email" | "manual";
  workerId?: string | null; // manual jobs can pick the worker
  customerName?: string | null;
  customerPhone?: string | null;
  customerEmail?: string | null;
  address?: string | null;
  jobTypeId?: string | null;
  urgency: Urgency;
  summary: string;
  slotStart?: string | null; // ISO; null for ASAP emergencies
  interimAdvice?: string | null;
}

/** Find or create a customer by phone or email within a company. */
export async function upsertCustomer(
  companyId: string,
  c: { name?: string | null; phone?: string | null; email?: string | null },
  demoCall = false,
): Promise<string> {
  const db = supabaseAdmin();
  const phone = demoCall ? phoneKey(c.phone) : "";
  if (phone) {
    const { data, error } = await db.from("customers").select("id, name")
      .eq("company_id", companyId).in("phone", phoneVariants(phone)).order("created_at").order("id");
    if (error) throw error;
    const existing = normalizedName(c.name) && data?.find(row => normalizedName(row.name) === normalizedName(c.name));
    if (existing) return existing.id;
    // A shared phone is not authority to rename a customer or inherit their email.
    const inserted = await db.from("customers")
      .insert({ company_id: companyId, name: c.name?.trim(), phone, email: c.email ?? null })
      .select("id").single();
    if (inserted.error) throw inserted.error;
    return inserted.data.id;
  }
  const match = c.phone
    ? await db.from("customers").select("id, name").eq("company_id", companyId).eq("phone", c.phone).maybeSingle()
    : c.email
      ? await db.from("customers").select("id, name").eq("company_id", companyId).eq("email", c.email).maybeSingle()
      : { data: null };

  if ("error" in match && match.error) throw match.error;
  if (match.data) {
    const patch: Record<string, string> = {};
    if (c.name && !match.data.name) patch.name = c.name;
    if (c.email) patch.email = c.email;
    if (c.phone) patch.phone = c.phone;
    if (Object.keys(patch).length) await db.from("customers").update(patch).eq("company_id", companyId).eq("id", match.data.id);
    return match.data.id as string;
  }
  const { data, error } = await db
    .from("customers")
    .insert({ company_id: companyId, name: c.name ?? null, phone: c.phone ?? null, email: c.email ?? null })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
}

/**
 * Single entry point for turning a call or email into a job. Used by both the
 * voice webhook and the email webhook so behaviour stays identical across channels.
 */
export async function createJobFromIntake(company: CompanyRow, intake: Intake) {
  const db = supabaseAdmin();
  const pack = getTradePack(company.trade_pack);
  const jobType = getJobType(pack, intake.jobTypeId);

  const start = intake.slotStart ? new Date(intake.slotStart) : null;
  const end = start ? new Date(start.getTime() + jobType.duration_minutes * 60_000) : null;

  // Worker: the one picked (manual jobs), else the first active worker.
  // Dispatch rules (area, skills, load) come later.
  let wq = db.from("workers").select("id, phone").eq("company_id", company.id).eq("active", true);
  if (intake.workerId) wq = wq.eq("id", intake.workerId);
  const [customerId, { data: worker, error: workerError }] = await Promise.all([
    upsertCustomer(company.id, {
      name: intake.customerName,
      phone: intake.customerPhone,
      email: intake.customerEmail,
    }, company.is_demo && intake.source === "call"),
    wq.order("created_at").limit(1).maybeSingle(),
  ]);

  if (workerError) throw workerError;
  if (intake.workerId && !worker) throw new Error("Inactive worker");
  const { data: job, error } = await db
    .from("jobs")
    .insert({
      company_id: company.id,
      ...(intake.source === "call" && intake.voiceJobId ? { id: intake.voiceJobId } : {}),
      ...(intake.source === "manual" && intake.manualJobId ? { id: intake.manualJobId } : {}),
      customer_id: customerId,
      worker_id: worker?.id ?? null,
      source: intake.source,
      status: start ? "scheduled" : "new",
      urgency: intake.urgency,
      job_type: jobType.id,
      summary: intake.summary,
      address: intake.address ?? null,
      scheduled_start: start?.toISOString() ?? null,
      scheduled_end: end?.toISOString() ?? null,
      interim_advice_given: intake.interimAdvice ?? null,
    })
    .select("id")
    .single();
  if (error) throw error;

  const result = { jobId: job.id as string, jobTypeLabel: jobType.label, start: start?.toISOString() ?? null };
  // Keep simulated calls in the dashboard without paging a real crew or owner.
  if (company.is_demo) return result;

  const card = {
    id: job.id as string,
    urgency: intake.urgency,
    jobTypeLabel: jobType.label,
    summary: intake.summary,
    customerName: intake.customerName ?? null,
    customerPhone: intake.customerPhone ?? null,
    address: intake.address ?? null,
    scheduledStart: start?.toISOString() ?? null,
    timezone: company.timezone,
    source: intake.source,
  };

  // Emergencies go to the on-call phone immediately; scheduled work goes to the assigned worker.
  // Plans without crew job cards send everything to the owner's/on-call phone.
  const crewCards = getPlan(company.plan).features.jobCardsToCrew;
  try {
  if (intake.urgency === "emergency" || !crewCards) {
    const destination = company.oncall_phone ?? company.owner_phone ?? worker?.phone;
    const delivery = await sendJobCard(destination, card);
    if (delivery !== "accepted") console.error("Emergency/owner job alert not accepted", { jobId: job.id, delivery, hasDestination: Boolean(destination) });
  } else {
    const destination = worker?.phone ?? company.oncall_phone;
    const delivery = await sendJobCard(destination, card);
    if (delivery !== "accepted") console.error("Crew job alert not accepted", { jobId: job.id, delivery, hasDestination: Boolean(destination) });
  }
  } catch {
    console.error("Crew notification failed after job creation", job.id);
  }
  try {
  await sendOwnerSummary(
    company.owner_phone,
    `${intake.urgency.toUpperCase()} ${jobType.label} via ${intake.source}` +
      (start ? ` booked ${formatLocal(start.toISOString(), company.timezone)}` : " (ASAP)") +
      (intake.address ? ` at ${intake.address}` : ""),
  );

  } catch {
    console.error("Owner notification failed after job creation", job.id);
  }

  // Text the homeowner: booking confirmation, or receipt for emergencies.
  const textJob = {
    id: job.id as string,
    scheduled_start: start?.toISOString() ?? null,
    address: intake.address ?? null,
    customerName: intake.customerName ?? null,
    customerPhone: intake.customerPhone ?? null,
  };
  try {
  if (start) await sendCustomerText(company, "confirmation", textJob);
  else if (intake.urgency === "emergency") await sendCustomerText(company, "emergency_ack", textJob);

  } catch {
    console.error("Customer notification failed after job creation", job.id);
  }

  return result;
}
