"use server";

import { shopPhone } from "@/lib/shop-phone";
import { outsideHours } from "./jobs/[id]/shop-time";
import { isSlotFree } from "@/lib/scheduling";
import { syncAfter } from "@/lib/google/sync";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { fromZonedTime } from "date-fns-tz";
import { getCtx, blockInPreview } from "@/lib/dashboard/data";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { createJobFromIntake, type CompanyRow } from "@/lib/jobs";
import { getTradePack, getJobType, type Urgency } from "@/lib/trade-packs";
import { sendEmail, inboundAddress } from "@/lib/email";
import { getPlan } from "@/lib/plans";
import { sendJobCard } from "@/lib/notify";
import { sendCustomerText, isSafeUrl } from "@/lib/customer-texts";

const STATUSES = ["new", "scheduled", "dispatched", "done", "cancelled"] as const;
const URGENCIES = ["emergency", "urgent", "routine"] as const;
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

function str(fd: FormData, k: string): string {
  return String(fd.get(k) ?? "").trim();
}

// ---------- Jobs ----------

async function requireOpening(companyId:string, slot:string, duration:number, back:string, jobId?:string) {
  let free = false;
  try { free = await isSlotFree(companyId,slot,duration,jobId); }
  catch { redirect(back + "?error=Calendar unavailable. Try again later."); }
  if (!free) redirect(back + "?error=Time unavailable. Choose another opening.");
}

export async function setJobStatus(fd: FormData) {
  const ctx = await getCtx();
  const id = str(fd, "id");
  const back = `/dashboard/jobs/${id}`;
  blockInPreview(ctx, back);
  const status = str(fd, "status");
  const previous = str(fd, "previous");
  if (![status, previous].every((v) => (STATUSES as readonly string[]).includes(v))) {
    redirect(back + "?error=Refresh the job and choose a status again.");
  }
  const supabase = await supabaseServer();
  if (status === "scheduled" || status === "dispatched") {
    const {data:existing} = await supabase.from("jobs").select("scheduled_start,scheduled_end")
      .eq("company_id",ctx.company.id).eq("id",id).maybeSingle();
    if (!existing) redirect(back+"?error=Job unavailable");
    if (existing.scheduled_start && (previous === "done" || previous === "cancelled")) {
      await requireOpening(ctx.company.id, existing.scheduled_start,
        (Date.parse(existing.scheduled_end)-Date.parse(existing.scheduled_start))/60000,back,id);
    }
  }
  const { data, error } = await supabase.from("jobs").update({ status })
    .eq("company_id", ctx.company.id).eq("id", id).eq("status", previous).select("status").maybeSingle();
  if (error) redirect(back + "?error=Could not update job status. Refresh and try again.");
  if (!data || data.status !== status) redirect(back + "?error=Job changed or unavailable. Check the current status.");
  syncAfter(ctx.company.id,id);
  let submitted = false;
  if (!ctx.company.is_demo && (status === "dispatched" || status === "done")) {
    try {
      const j = await jobForText(id, ctx.company.id);
      if (j) submitted = await sendCustomerText(ctx.company, status === "dispatched" ? "on_the_way" : "review_request", j);
    } catch {
      console.error("Customer text unavailable after job status update");
    }
  }
  revalidatePath("/dashboard", "layout");
  if (status === "dispatched") redirect(back + "?dispatch=" + (submitted ? "accepted" : "skipped"));
  redirect(`${back}?saved=1`);
}

/** Job details needed for a customer text, read through RLS. */
async function jobForText(id: string, companyId: string) {
  const supabase = await supabaseServer();
  const { data } = await supabase
    .from("jobs")
    .select("id, scheduled_start, address, customer:customers(name, phone), worker:workers(name)").eq("company_id", companyId)
    .eq("id", id)
    .maybeSingle();
  if (!data) return null;
  const j = data as unknown as {
    id: string; scheduled_start: string | null; address: string | null;
    customer: { name: string | null; phone: string | null } | null; worker: { name: string } | null;
  };
  return {
    id: j.id,
    scheduled_start: j.scheduled_start,
    address: j.address,
    customerName: j.customer?.name ?? null,
    customerPhone: j.customer?.phone ?? null,
    workerName: j.worker?.name?.split(" ")[0] ?? null,
  };
}

export async function assignWorker(fd: FormData) {
  const ctx = await getCtx();
  const id = str(fd, "id");
  const back = `/dashboard/jobs/${id}`;
  blockInPreview(ctx, back);
  const workerId = str(fd, "worker_id") || null;
  const supabase = await supabaseServer();
  if (workerId) {
    const { data: worker } = await supabase.from("workers").select("id").eq("id", workerId)
      .eq("company_id", ctx.company.id).eq("active", true).maybeSingle();
    if (!worker) redirect(back + "?error=Choose an active member of your crew.");
  }
  const saved = await supabase.from("jobs").update({ worker_id: workerId }).eq("id", id)
    .eq("company_id", ctx.company.id).select("id").single();
  if (saved.error || !saved.data) redirect(back + "?error=Could not save assignment.");
  let sms = "";

  // Text the newly assigned worker the job card.
  if (workerId && fd.get("notify") && ctx.company.is_demo) {
    sms = "demo";
  } else if (workerId && fd.get("notify")) {
    sms = "failed";
    const { data: job } = await supabase
      .from("jobs")
      .select("id, urgency, job_type, summary, address, source, scheduled_start, customer:customers(name, phone), worker:workers(phone, active)")
      .eq("id", id).eq("company_id", ctx.company.id).eq("worker_id", workerId)
      .maybeSingle();
    if (job) {
      const j = job as unknown as {
        id: string; urgency: Urgency; job_type: string | null; summary: string; address: string | null;
        source: "call" | "email" | "manual"; scheduled_start: string | null;
        customer: { name: string | null; phone: string | null } | null; worker: { phone: string; active: boolean } | null;
      };
      if (j.worker?.active) sms = await sendJobCard(j.worker.phone, {
        id: j.id,
        urgency: j.urgency,
        jobTypeLabel: getJobType(getTradePack(ctx.company.trade_pack), j.job_type).label,
        summary: j.summary,
        customerName: j.customer?.name ?? null,
        customerPhone: j.customer?.phone ?? null,
        address: j.address,
        scheduledStart: j.scheduled_start,
        timezone: ctx.company.timezone,
        source: j.source,
      });
    }
  }
  revalidatePath("/dashboard", "layout");
  redirect(sms ? `${back}?sms=${sms}` : `${back}?saved=1`);
}

export async function rescheduleJob(fd: FormData) {
  const ctx = await getCtx();
  const id = str(fd, "id");
  const back = `/dashboard/jobs/${id}`;
  blockInPreview(ctx, back);
  const date = str(fd, "date");
  const time = str(fd, "time");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) redirect(`${back}?error=Pick a date and time`);

  const supabase = await supabaseServer();
  const { data: job } = await supabase.from("jobs").select("job_type, status, scheduled_start, scheduled_end").eq("company_id", ctx.company.id).eq("id", id).maybeSingle();
  if (!job) redirect("/dashboard/jobs");
  if (job.status === "done" || job.status === "cancelled") redirect(`${back}?error=Reopen the job before changing its time`);
  const duration = getJobType(getTradePack(ctx.company.trade_pack), job.job_type).duration_minutes;
  const start = fromZonedTime(`${date}T${time}:00`, ctx.company.timezone);
  if (start <= new Date()) redirect(`${back}?error=That time is in the past`);
  if (outsideHours(date,time,duration,ctx.company.business_hours) && str(fd,"after_hours") !== date+"T"+time)
    redirect(back+"?error=Confirm the visit outside shop hours before saving.");
  await requireOpening(ctx.company.id,start.toISOString(),duration,back,id);
  let update = supabase
    .from("jobs")
    .update({
      scheduled_start: start.toISOString(),
      scheduled_end: new Date(start.getTime() + duration * 60_000).toISOString(),
      status: job.status === "new" ? "scheduled" : job.status,
    })
    .eq("company_id", ctx.company.id).eq("id", id).eq("status", job.status);
  if (job.scheduled_start) update = update.eq("scheduled_start", job.scheduled_start);
  else update = update.is("scheduled_start", null);
  if (job.scheduled_end) update = update.eq("scheduled_end", job.scheduled_end);
  else update = update.is("scheduled_end", null);
  const { data: saved, error: saveError } = await update.select("id").maybeSingle();
  if (saveError?.code === "23P01") redirect(`${back}?error=Time unavailable. Choose another opening.`);
  if (saveError || !saved) redirect(`${back}?error=Job changed or could not be saved. Refresh and retry.`);
  syncAfter(ctx.company.id, id);
  const j = await jobForText(id, ctx.company.id);
  if (j) await sendCustomerText(ctx.company, "confirmation", j);
  revalidatePath("/dashboard", "layout");
  redirect(`${back}?saved=1`);
}

export async function createManualJob(fd: FormData) {
  const ctx = await getCtx();
  blockInPreview(ctx, "/dashboard/jobs/new");
  const urgency = str(fd, "urgency") as Urgency;
  const summary = str(fd, "summary");
  const name = str(fd, "customer_name");
  const phone = str(fd, "customer_phone");
  if (!summary || !(phone || str(fd, "customer_email")) || !(URGENCIES as readonly string[]).includes(urgency)) {
    redirect("/dashboard/jobs/new?error=Add a description, a phone or email, and an urgency");
  }
  const date = str(fd, "date");
  const time = str(fd, "time");
  const slot = date && time ? fromZonedTime(`${date}T${time}:00`, ctx.company.timezone).toISOString() : null;

  if (slot) await requireOpening(ctx.company.id,slot,
    getJobType(getTradePack(ctx.company.trade_pack),str(fd,"job_type")).duration_minutes,"/dashboard/jobs/new");
  const { jobId } = await createJobFromIntake(ctx.company as unknown as CompanyRow, {
    source: "manual",
    customerName: name || null,
    customerPhone: phone || null,
    customerEmail: str(fd, "customer_email") || null,
    address: str(fd, "address") || null,
    jobTypeId: str(fd, "job_type"),
    urgency,
    summary,
    slotStart: slot,
    workerId: str(fd, "worker_id") || null,
  }).catch(() => redirect("/dashboard/jobs?error=Could not confirm the save. Check Jobs before retrying."));
  revalidatePath("/dashboard", "layout");
  redirect(`/dashboard/jobs/${jobId}?saved=1`);
}

// ---------- Inbox ----------

export async function replyToThread(fd: FormData) {
  const ctx = await getCtx();
  const id = str(fd, "id");
  const back = `/dashboard/inbox/${id}`;
  blockInPreview(ctx, back);
  const body = str(fd, "body");
  if (!body) redirect(`${back}?error=Write a reply first`);

  const supabase = await supabaseServer();
  // Read through RLS first so a user can only reply to their own company's threads.
  const { data: thread } = await supabase
    .from("email_threads")
    .select("id, subject, customer:customers(email)").eq("company_id", ctx.company.id)
    .eq("id", id)
    .maybeSingle();
  const to = (thread as unknown as { customer: { email: string | null } | null } | null)?.customer?.email;
  if (!thread || !to) redirect(`${back}?error=This customer has no email address`);

  const c = ctx.company;
  const messageId = await sendEmail({
    fromName: c.reply_from_name ?? c.name,
    fromLocal: c.slug,
    to,
    replyTo: inboundAddress(c.slug),
    subject: thread.subject?.toLowerCase().startsWith("re:") ? thread.subject : `Re: ${thread.subject ?? "Your service request"}`,
    body,
  });
  if (!messageId) redirect(`${back}?error=The email didn't send. Try again in a minute.`);

  await supabaseAdmin().from("email_messages").insert({
    thread_id: id,
    company_id: c.id,
    direction: "outbound",
    from_email: `${c.slug}@${process.env.EMAIL_FROM_DOMAIN}`,
    to_email: to,
    subject: thread.subject,
    body,
    provider_message_id: messageId,
  });
  await supabase.from("email_threads").update({ status: "closed", updated_at: new Date().toISOString() }).eq("company_id", ctx.company.id).eq("id", id);
  revalidatePath("/dashboard", "layout");
  redirect(`${back}?saved=1`);
}

export async function setThreadStatus(fd: FormData) {
  const ctx = await getCtx();
  const id = str(fd, "id");
  const back = `/dashboard/inbox/${id}`;
  blockInPreview(ctx, back);
  const status = str(fd, "status");
  if (!["open", "closed", "needs_human"].includes(status)) return;
  const supabase = await supabaseServer();
  await supabase.from("email_threads").update({ status, updated_at: new Date().toISOString() }).eq("company_id", ctx.company.id).eq("id", id);
  revalidatePath("/dashboard", "layout");
  redirect(`${back}?saved=1`);
}

// ---------- Crew ----------

export async function removeWorker(fd: FormData) {
  const ctx = await getCtx();
  const back = "/dashboard/crew";
  blockInPreview(ctx, back);
  const id = str(fd, "id");
  const db = await supabaseServer();
  // Check all open assignments, even if the dashboard's job list is truncated.
  const { count, error } = await db.from("jobs").select("id", { head: true, count: "exact" })
    .eq("company_id", ctx.company.id).eq("worker_id", id).in("status", ["new", "scheduled", "dispatched"]);
  if (error || count === null) redirect(back + "?error=Could not check open jobs. Please retry.");
  if (count) redirect(back + "?error=Reassign open jobs before removing this crew member.");
  const result = await db.from("workers").delete().eq("company_id", ctx.company.id).eq("id", id).select("id").single();
  if (result.error || !result.data) redirect(back + "?error=Could not remove this crew member. Refresh and retry.");
  revalidatePath("/dashboard", "layout");
  redirect(back + "?saved=1");
}

function mobileDigits(phone: string) {
  return phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
}

export async function addWorker(fd: FormData) {
  const ctx = await getCtx();
  blockInPreview(ctx, "/dashboard/crew");
  const name = str(fd, "name");
  const phone = shopPhone(str(fd, "phone"));
  if (!name || !phone) redirect("/dashboard/crew?error=Add a name and a valid mobile number");

  const supabase = await supabaseServer();
  const max = getPlan(ctx.company.plan).maxWorkers;
  const { count, error: countError } = await supabase.from("workers").select("id", { count: "exact", head: true }).eq("company_id", ctx.company.id).eq("active", true);
  if (countError || count == null) redirect("/dashboard/crew?error=Could not check your crew limit. Please retry.");
  if (max !== null && count >= max) redirect(`/dashboard/crew?limit=${max}`);
  const { data: existing, error } = await supabase.from("workers").select("phone").eq("company_id", ctx.company.id);
  if (error) redirect("/dashboard/crew?error=Could not check the crew list.");
  if (existing?.some((w) => mobileDigits(w.phone) === mobileDigits(phone))) {
    redirect("/dashboard/crew?error=This mobile is already on your crew. Check paused members too.");
  }
  const added = await supabase.from("workers").insert({ company_id: ctx.company.id, name, phone });
  if (added.error) redirect("/dashboard/crew?error=Could not save this crew member.");
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard/crew?saved=1");
}

export async function setWorkerActive(fd: FormData) {
  const ctx = await getCtx();
  blockInPreview(ctx, "/dashboard/crew");
  const id = str(fd, "id");
  const active = str(fd, "active") === "true";
  const supabase = await supabaseServer();
  if (active) {
    const max = getPlan(ctx.company.plan).maxWorkers;
    const { count, error: countError } = await supabase.from("workers").select("id", { count: "exact", head: true }).eq("company_id", ctx.company.id).eq("active", true);
    if (countError || count == null) redirect("/dashboard/crew?error=Could not check your crew limit. Please retry.");
    if (max !== null && count >= max) redirect(`/dashboard/crew?limit=${max}`);
  }
  const changed = await supabase.from("workers").update({ active }).eq("company_id", ctx.company.id).eq("id", id).select("id").single();
  if (changed.error || !changed.data) redirect("/dashboard/crew?error=Could not change crew status. Refresh and try again.");
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard/crew?saved=1");
}

// ---------- Settings ----------

export async function saveSettings(fd: FormData) {
  const ctx = await getCtx();
  blockInPreview(ctx, "/dashboard/settings");
  const owner = str(fd, "owner_phone");
  const oncall = str(fd, "oncall_phone");
  if (owner && !shopPhone(owner)) redirect("/dashboard/settings?error=Check the owner mobile number.");
  if (oncall && !shopPhone(oncall)) redirect("/dashboard/settings?error=Check the on-call mobile number.");
  const review = str(fd, "google_review_url");
  if ((review || fd.get("text_review_requests")) && (!isSafeUrl(review) || review.length > 300))
    redirect("/dashboard/settings?error=Enter a valid HTTPS review link up to 300 characters.");
  const hours: Record<string, [string, string] | null> = {};
  for (const key of DAYS) {
    const open = str(fd, `${key}_open`);
    const close = str(fd, `${key}_close`);
    const enabled = fd.get(`${key}_on`);
    const valid = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (enabled && (!valid.test(open) || !valid.test(close) || open >= close))
      redirect(`/dashboard/settings?error=Check ${key.toUpperCase()} hours. Closing time must be after opening time.`);
    hours[key] = enabled ? [open, close] : null;
  }
  const supabase = await supabaseServer();
  const saved = await supabase
    .from("companies")
    .update({
      name: str(fd, "name") || ctx.company.name,
      service_area: str(fd, "service_area") || null,
      owner_phone: shopPhone(owner) || null,
      oncall_phone: shopPhone(oncall) || null,
      reply_from_name: str(fd, "reply_from_name") || null,
      business_hours: hours,
      google_review_url: isSafeUrl(str(fd, "google_review_url")) ? str(fd, "google_review_url").slice(0, 300) : null,
      missed_call_textback: fd.get("missed_call_textback") === "on",
      weekly_report: fd.get("weekly_report") === "on",
      // Pro-only toggles are greyed out on lower plans; leave their saved values alone there.
      ...(getPlan(ctx.company.plan).features.customerTexts
        ? {
            text_confirmations: fd.get("text_confirmations") === "on",
            text_reminders: fd.get("text_reminders") === "on",
            text_on_the_way: fd.get("text_on_the_way") === "on",
            text_review_requests: fd.get("text_review_requests") === "on" && isSafeUrl(str(fd, "google_review_url")),
          }
        : {}),
    })
    .eq("id", ctx.company.id).select("id").single();
  if (saved.error || !saved.data) redirect("/dashboard/settings?error=Could not save your settings. Check your access and try again.");
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard/settings?saved=1");
}

// ---------- Shop profile ----------

export async function saveProfile(fd: FormData) {
  const ctx = await getCtx();
  blockInPreview(ctx, "/dashboard/profile");
  const { PROFILE_LIMITS: L } = await import("@/lib/profile");
  const t = (k: string) => str(fd, k).slice(0, L.text) || null;
  const faq: { q: string; a: string }[] = [];
  for (let i = 0; i < L.faqItems; i++) {
    const q = str(fd, `faq_q_${i}`).slice(0, L.faqQ);
    const a = str(fd, `faq_a_${i}`).slice(0, L.faqA);
    if (q && a) faq.push({ q, a });
  }
  const supabase = await supabaseServer();
  const saved = await supabase
    .from("companies")
    .update({
      services_offered: t("services_offered"),
      services_not_offered: t("services_not_offered"),
      pricing_policy: t("pricing_policy"),
      payment_methods: t("payment_methods"),
      warranty: t("warranty"),
      emergency_notes: t("emergency_notes"),
      faq,
    })
    .eq("id", ctx.company.id).select("id").single();
  if (saved.error || !saved.data) redirect("/dashboard/profile?error=Could not save your profile. Check your access and try again.");
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard/profile?saved=1");
}

// ---------- Terms ----------

export async function acceptTerms() {
  const ctx = await getCtx();
  blockInPreview(ctx, "/dashboard");
  const { TERMS_VERSION } = await import("@/lib/terms");
  const supabase = await supabaseServer();
  await supabase.rpc("accept_terms", { p_company: ctx.company.id, p_terms_version: TERMS_VERSION });
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard?saved=1");
}
