"use server";

import { createHash } from "node:crypto";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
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

export async function setJobStatus(fd: FormData) {
  const ctx = await getCtx();
  const id = str(fd, "id");
  const back = `/dashboard/jobs/${id}`;
  blockInPreview(ctx, back);
  const status = str(fd, "status");
  const previous = str(fd, "previous");
  // A repeated state is not a transition and must never trigger another notification.
  if (status === previous) redirect(back + "?error=Status unchanged. Refresh the job.");
  if (![status, previous].every((v) => (STATUSES as readonly string[]).includes(v))) {
    redirect(back + "?error=Refresh the job and choose a status again.");
  }
  // A reschedule can leave the job status unchanged. Match the displayed interval too.
  const start = fd.get("original_start");
  const end = fd.get("original_end");
  if (typeof start !== "string" || typeof end !== "string") {
    redirect(back + "?error=Refresh the job before changing its status.");
  }
  const supabase = await supabaseServer();
  let update = supabase.from("jobs").update({ status })
    .eq("company_id", ctx.company.id).eq("id", id).eq("status", previous);
  update = start ? update.eq("scheduled_start", start) : update.is("scheduled_start", null);
  update = end ? update.eq("scheduled_end", end) : update.is("scheduled_end", null);
  const { data, error } = await update.select("id,status").maybeSingle();
  if (error) redirect(back + "?error=Could not update job status. Refresh and try again.");
  if (data?.id !== id || data.status !== status) redirect(back + "?error=Job changed or unavailable. Check the current status.");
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
    .select("id, scheduled_start, address, customer:customers(name, phone), worker:workers(name)")
    .eq("company_id", companyId).eq("id", id)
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
  const selected = fd.get("worker_id");
  const original = fd.get("original_worker");
  const start = fd.get("original_start");
  const end = fd.get("original_end");
  const status = str(fd, "previous");
  if (!id || typeof selected !== "string" || typeof original !== "string" ||
      typeof start !== "string" || typeof end !== "string" || selected !== selected.trim() ||
      !["new","scheduled","dispatched"].includes(status)) {
    redirect(back + "?error=Refresh the open job before assigning a crew member.");
  }
  if (original === selected) redirect(back + "?error=Assignment unchanged. No message sent.");
  const workerId = selected || null;
  const supabase = await supabaseServer().catch(() => null);
  if (!supabase) redirect(back + "?error=Crew unavailable. Refresh the job.");
  if (workerId) {
    let verified = false;
    try {
      const { data, error } = await supabase.from("workers").select("id,company_id,active").eq("id", workerId)
        .eq("company_id", ctx.company.id).eq("active", true).maybeSingle();
      verified = !error && data?.id === workerId && data.company_id === ctx.company.id && data.active === true;
    } catch { /* Never save against an unverified roster. */ }
    if (!verified) redirect(back + "?error=Could not verify an active crew member. Refresh the job.");
  }

  // A second dispatcher or double submission must still match the displayed job.
  let confirmed = false;
  try {
    let update = supabase.from("jobs").update({ worker_id: workerId })
      .eq("id", id).eq("company_id", ctx.company.id).eq("status", status);
    update = original ? update.eq("worker_id", original) : update.is("worker_id", null);
    update = start ? update.eq("scheduled_start", start) : update.is("scheduled_start", null);
    update = end ? update.eq("scheduled_end", end) : update.is("scheduled_end", null);
    const { data, error } = await update.select("id,company_id,worker_id").maybeSingle();
    confirmed = !error && data?.id === id && data.company_id === ctx.company.id && data.worker_id === workerId;
  } catch { /* A lost response may follow a successful save. */ }
  if (!confirmed) redirect(back + "?error=Assignment unconfirmed. Refresh and check the current crew before retrying.");
  let sms = "";
  if (!ctx.company.is_demo && workerId && fd.get("notify") === "on") {
    sms = "failed";
    try {
      const { data, error } = await supabase.from("jobs")
        .select("id,company_id,status,urgency,job_type,summary,address,source,scheduled_start,scheduled_end,customer:customers(company_id,name,phone),worker:workers(id,company_id,phone,active)")
        .eq("id", id).eq("company_id", ctx.company.id).eq("worker_id", workerId)
        .maybeSingle();
      const j = data as unknown as {
        id: string; company_id: string; status: string; urgency: Urgency; job_type: string | null;
        summary: string; address: string | null; source: "call" | "email" | "manual";
        scheduled_start: string | null; scheduled_end: string | null;
        customer: { company_id: string; name: string | null; phone: string | null } | null;
        worker: { id: string; company_id: string; phone: string; active: boolean } | null;
      } | null;
      if (!error && j?.id === id && j.company_id === ctx.company.id && j.status === status &&
          (j.scheduled_start ?? "") === start && (j.scheduled_end ?? "") === end &&
          (j.customer === null || j.customer?.company_id === ctx.company.id) &&
          j.worker?.id === workerId && j.worker.company_id === ctx.company.id && j.worker.active === true) {
        sms = await sendJobCard(j.worker.phone, {
          id: j.id, urgency: j.urgency,
          jobTypeLabel: getJobType(getTradePack(ctx.company.trade_pack), j.job_type).label,
          summary: j.summary, customerName: j.customer?.name ?? null, customerPhone: j.customer?.phone ?? null,
          address: j.address, scheduledStart: j.scheduled_start, timezone: ctx.company.timezone, source: j.source,
        });
      }
    } catch { /* Preserve the confirmed assignment. Never retry an uncertain notification here. */ }
  }
  revalidatePath("/dashboard", "layout");
  redirect(sms ? `${back}?sms=${sms}` : `${back}?saved=1`);
}

function localStart(date: string, time: string, tz: string, back: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
    redirect(back + "?error=Pick both a date and a time");
  }
  const start = fromZonedTime(`${date}T${time}:00`, tz);
  if (!Number.isFinite(start.getTime()) || formatInTimeZone(start, tz, "yyyy-MM-dd HH:mm") !== date + " " + time) {
    redirect(back + "?error=Choose a valid local date and time");
  }
  // A wall-clock input cannot identify which Toronto fall-back hour was intended.
  if ([-1, 1].some(h => formatInTimeZone(new Date(+start + h * 3600000), tz, "yyyy-MM-dd HH:mm") === date + " " + time)) {
    redirect(back + "?error=That hour occurs twice. Choose another time");
  }
  if (start <= new Date()) redirect(back + "?error=Choose a future time");
  return start;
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
  const { data: job, error: readError } = await supabase.from("jobs").select("job_type, status, scheduled_start, scheduled_end").eq("company_id", ctx.company.id).eq("id", id).maybeSingle();
  if (readError) redirect(`${back}?error=Could not verify this job. Refresh and retry.`);
  if (!job) redirect("/dashboard/jobs");
  if (job.status === "done" || job.status === "cancelled") redirect(`${back}?error=Reopen the job before changing its time`);
  // Preserve elapsed time across changes in job defaults and local UTC offsets.
  const duration = job.scheduled_start == null && job.scheduled_end == null
    ? getJobType(getTradePack(ctx.company.trade_pack), job.job_type).duration_minutes
    : job.scheduled_start && job.scheduled_end
      ? (Date.parse(job.scheduled_end) - Date.parse(job.scheduled_start)) / 60_000
      : NaN;
  if (!Number.isFinite(duration) || duration <= 0) redirect(`${back}?error=Check the existing appointment duration before moving it.`);
  const start = localStart(date, time, ctx.company.timezone, back);
  if (job.status !== "new" && job.scheduled_start && Date.parse(job.scheduled_start) === +start) {
    redirect(`${back}?saved=1`);
  }
  // Match the appointment the dispatcher saw, even if it changed before this request began.
  if (fd.get("original_start") !== (job.scheduled_start ?? "") ||
      fd.get("original_end") !== (job.scheduled_end ?? "") ||
      fd.get("original_zone") !== ctx.company.timezone) {
    redirect(`${back}?error=Appointment changed. Review the latest time before saving again.`);
  }
  const end = new Date(+start + duration * 60_000).toISOString();
  // Overlap check that ignores this job itself (it may already sit near that slot).
  const { count, error: availabilityError } = await supabaseAdmin()
    .from("jobs")
    .select("id", { count: "exact", head: true })
    .eq("company_id", ctx.company.id)
    .neq("id", id)
    .in("status", ["scheduled", "dispatched"])
    .lt("scheduled_start", end)
    .gt("scheduled_end", start.toISOString());
  if (availabilityError || typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) redirect(`${back}?error=Could not verify availability. Please retry`);
  if (count > 0) redirect(`${back}?error=That time overlaps another job`);
  let update = supabase
    .from("jobs")
    .update({
      scheduled_start: start.toISOString(),
      scheduled_end: end,
      status: job.status === "new" ? "scheduled" : job.status,
    })
    .eq("company_id", ctx.company.id).eq("id", id).eq("status", job.status);
  if (job.scheduled_start) update = update.eq("scheduled_start", job.scheduled_start);
  else update = update.is("scheduled_start", null);
  update = job.scheduled_end ? update.eq("scheduled_end", job.scheduled_end) : update.is("scheduled_end", null);
  const { data: saved, error: saveError } = await update.select("id").maybeSingle();
  if (saveError?.code === "23P01") redirect(`${back}?error=Time unavailable. Choose another opening.`);
  if (saveError || saved?.id !== id) redirect(`${back}?error=Job changed or could not be saved. Refresh and retry.`);
  if (!ctx.company.is_demo) {
    try {
      const j = await jobForText(id, ctx.company.id);
      if (j?.scheduled_start && Date.parse(j.scheduled_start) === +start) {
        await sendCustomerText(ctx.company, "confirmation", j);
      }
    } catch {
      console.error("Confirmation failed after reschedule");
    }
  }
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

  const token = str(fd, "request_id");
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(token)) {
    redirect("/dashboard/jobs/new?error=Refresh this form before saving.");
  }
  const hash = createHash("sha256").update(JSON.stringify(["ringer.manual", ctx.company.id, token.toLowerCase()])).digest("hex");
  const manualJobId = [hash.slice(0, 8), hash.slice(8, 12), "8" + hash.slice(13, 16),
    "a" + hash.slice(17, 20), hash.slice(20, 32)].join("-");
  const db = await supabaseServer();
  const existing = () => db.from("jobs").select("id").eq("company_id", ctx.company.id)
    .eq("source", "manual").eq("id", manualJobId).maybeSingle();
  const prior = await existing();
  if (prior.error) redirect("/dashboard/jobs/new?error=Could not verify this request. Check your jobs before retrying.");
  if (prior.data) redirect(`/dashboard/jobs/${manualJobId}`);
  // A retry may arrive after its original appointment has begun.
  const slot = date || time ? localStart(date, time, ctx.company.timezone, "/dashboard/jobs/new").toISOString() : null;
  const { jobId } = await createJobFromIntake(ctx.company as unknown as CompanyRow, {
    source: "manual",
    manualJobId,
    customerName: name || null,
    customerPhone: phone || null,
    customerEmail: str(fd, "customer_email") || null,
    address: str(fd, "address") || null,
    jobTypeId: str(fd, "job_type"),
    urgency,
    summary,
    slotStart: slot,
    workerId: str(fd, "worker_id") || null,
  }).catch(async (error: unknown) => {
    if ((await existing()).data) redirect(`/dashboard/jobs/${manualJobId}`);
    if (error && typeof error === "object" && "code" in error && error.code === "23P01") {
      redirect("/dashboard/jobs/new?error=That time overlaps another job. Choose another time.");
    }
    redirect("/dashboard/jobs/new?error=Could not confirm the save. Check your jobs before retrying.");
  });
  revalidatePath("/dashboard", "layout");
  redirect(`/dashboard/jobs/${jobId}?saved=1`);
}

// ---------- Inbox ----------

export async function replyToThread(fd: FormData) {
  const ctx = await getCtx();
  const id = str(fd, "id");
  const back = `/dashboard/inbox/${id}`;
  blockInPreview(ctx, back);
  if (ctx.company.is_demo) redirect(`${back}?error=Email sending is disabled for demo shops.`);
  const body = str(fd, "body");
  if (!body) redirect(`${back}?error=Write a reply first`);

  const supabase = await supabaseServer();
  // Read through RLS first so a user can only reply to their own company's threads.
  const { data: thread } = await supabase
    .from("email_threads")
    .select("id, subject, customer:customers(email)")
    .eq("company_id", ctx.company.id)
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

  const logged = await supabaseAdmin().from("email_messages").insert({
    thread_id: id,
    company_id: c.id,
    direction: "outbound",
    from_email: `${c.slug}@${process.env.EMAIL_FROM_DOMAIN}`,
    to_email: to,
    subject: thread.subject,
    body,
    provider_message_id: messageId,
  });
  if (logged.error) redirect(`${back}?error=Email sent but history could not be saved. Do not resend.`);
  const closed = await supabase.from("email_threads").update({ status: "closed", updated_at: new Date().toISOString() })
    .eq("company_id", c.id).eq("id", id).select("id").single();
  if (closed.error) redirect(`${back}?error=Email sent. Close this thread manually. Do not resend.`);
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
  const { data: updated, error } = await supabase.from("email_threads")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("company_id", ctx.company.id)
    .eq("id", id)
    .select("id")
    .maybeSingle();
  if (error || !updated) redirect(`${back}?error=Could not update this conversation. Refresh and retry.`);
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
  const phone = str(fd, "phone");
  if (!name || !/^[+()\d\s.-]{10,20}$/.test(phone)) redirect("/dashboard/crew?error=Add a name and a valid mobile number");

  const supabase = await supabaseServer();
  const max = getPlan(ctx.company.plan).maxWorkers;
  const { count, error: countError } = await supabase.from("workers").select("id", { count: "exact", head: true }).eq("company_id", ctx.company.id).eq("active", true);
  if (countError || count === null) redirect("/dashboard/crew?error=Could not verify your crew limit. Please retry.");
  if (max !== null && (count ?? 0) >= max) redirect(`/dashboard/crew?limit=${max}`);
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
  if (countError || count === null) redirect("/dashboard/crew?error=Could not verify your crew limit. Please retry.");
    if (max !== null && (count ?? 0) >= max) redirect(`/dashboard/crew?limit=${max}`);
  }
  const { data: updated, error: updateError } = await supabase.from("workers")
    .update({ active })
    .eq("company_id", ctx.company.id)
    .eq("id", id)
    .select("id")
    .maybeSingle();
  if (updateError || !updated) redirect("/dashboard/crew?error=Could not update this crew member. Refresh and retry.");
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard/crew?saved=1");
}

// ---------- Settings ----------

export async function saveSettings(fd: FormData) {
  const ctx = await getCtx();
  blockInPreview(ctx, "/dashboard/settings");
  const hours: Record<string, [string, string] | null> = {};
  for (const key of DAYS) {
    const open = str(fd, `${key}_open`);
    const close = str(fd, `${key}_close`);
    if (!fd.has(`${key}_on`)) {
      hours[key] = null;
      continue;
    }
    const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    if (!clock.test(open) || !clock.test(close) || open >= close) {
      redirect(`/dashboard/settings?error=Check ${key.toUpperCase()} hours. Enter a closing time after opening or uncheck that day. Nothing saved.`);
    }
    hours[key] = [open, close];
  }
  const supabase = await supabaseServer();
  const { data: savedShop, error: settingsError } = await supabase
    .from("companies")
    .update({
      name: str(fd, "name") || ctx.company.name,
      service_area: str(fd, "service_area") || null,
      owner_phone: str(fd, "owner_phone") || null,
      oncall_phone: str(fd, "oncall_phone") || null,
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
  if (settingsError || savedShop?.id !== ctx.company.id) redirect("/dashboard/settings?error=Settings could not be saved. Please retry.");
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
  const { data: saved, error: saveError } = await supabase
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
    .eq("id", ctx.company.id)
    .select("id")
    .maybeSingle();
  if (saveError || !saved) redirect("/dashboard/profile?error=Profile could not be saved. Please retry.");
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard/profile?saved=1");
}

// ---------- Terms ----------

export async function acceptTerms() {
  const ctx = await getCtx();
  blockInPreview(ctx, "/dashboard");
  const { TERMS_VERSION } = await import("@/lib/terms");
  const supabase = await supabaseServer();
  const { error: termsError } = await supabase.rpc("accept_terms", { p_company: ctx.company.id, p_terms_version: TERMS_VERSION });
  if (termsError) redirect("/dashboard?error=Could not record terms acceptance. Please retry.");
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard?saved=1");
}

export async function reviewCall(fd: FormData) {
  const ctx = await getCtx();
  blockInPreview(ctx, "/dashboard/calls");
  const id = String(fd.get("id") ?? "").trim();
  let confirmed = false;
  if (id) {
    try {
      const db = await supabaseServer();
      const { data, error } = await db.from("call_watch").update({ reviewed: true })
        .eq("company_id", ctx.company.id).eq("id", id).select("id").single();
      confirmed = !error && data?.id === id;
    } catch {
      // A lost response does not confirm that the flag was cleared.
    }
  }
  if (!confirmed) redirect("/dashboard/calls?review=failed");
  revalidatePath("/dashboard/calls");
  revalidatePath("/dashboard");
}
