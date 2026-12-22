import { redirect } from "next/navigation";
import { addDays } from "date-fns";
import { fromZonedTime, formatInTimeZone } from "date-fns-tz";
import { supabaseServer, requireCompany } from "@/lib/supabase/server";
import { usageSummary } from "@/lib/usage";
import { getPlan } from "@/lib/plans";
import { PREVIEW_COMPANY, PREVIEW_WORKERS, previewData } from "./fixtures";
import type { Call, Company, Ctx, CustomerSummary, CustomerText, Job, Thread, Usage, WorkerRef } from "./types";
import { isAfterHours } from "@/lib/hours";

/**
 * Every dashboard page reads through this file.
 *
 * Demo mode: set DASHBOARD_PREVIEW=1 to show sample data with no login and no
 * database. Use it ONLY on a separate demo deployment (e.g. demo.getringer.ca)
 * for sales calls; it replaces the real dashboard for everyone on that deployment.
 */
export function isPreview(): boolean {
  return process.env.DASHBOARD_PREVIEW === "1";
}

export async function getCtx(): Promise<Ctx> {
  if (isPreview()) return { company: PREVIEW_COMPANY, preview: true };
  const { company, role } = await requireCompany();
  return { company: company as Company, role, preview: false };
}

const JOB_SELECT =
  "id, status, urgency, job_type, summary, address, source, scheduled_start, scheduled_end, interim_advice_given, created_at, customer:customers(id, name, phone, email), worker:workers(id, name, phone, active)";

/** Start and end of "today" in the shop's own timezone, as UTC instants. */
export function todayRange(tz: string, now = new Date()): [Date, Date] {
  // Increment the calendar date without applying the server's UTC offset.
  // Convert each midnight independently so DST days can span 23 or 25 hours.
  const day = formatInTimeZone(now, tz, "yyyy-MM-dd");
  const next = new Date(day + "T00:00:00Z");
  next.setUTCDate(next.getUTCDate() + 1);
  const tomorrow = next.toISOString().slice(0, 10);
  return [fromZonedTime(day + "T00:00:00", tz), fromZonedTime(tomorrow + "T00:00:00", tz)];
}

export type JobTab = "open" | "today" | "upcoming" | "done";

function cleanQuery(q: string | undefined): string {
  // Keep it safe for PostgREST's or() syntax: letters, digits, spaces, a few separators.
  return (q ?? "").replace(/[^\p{L}\p{N}\s@.\-]/gu, "").trim().slice(0, 60);
}

function matches(job: Job, q: string): boolean {
  const hay = [job.summary, job.address, job.customer?.name, job.customer?.phone].filter(Boolean).join(" ").toLowerCase();
  return hay.includes(q.toLowerCase());
}

// Keep query scoping and independently reject incomplete or mixed-shop results.
function shopRows<T>(ctx: Ctx, rows: unknown): T[] {
  if (!ctx.company.id || !Array.isArray(rows) || rows.some(row => row?.company_id !== ctx.company.id))
    throw new Error("Could not verify dashboard records");
  return rows as T[];
}

export async function listJobs(ctx: Ctx, tab: JobTab, q?: string): Promise<Job[]> {
  const query = cleanQuery(q);
  const [start, end] = todayRange(ctx.company.timezone);

  if (ctx.preview) {
    let jobs = previewData().jobs;
    if (tab === "open") jobs = jobs.filter((j) => ["new", "scheduled", "dispatched"].includes(j.status));
    if (tab === "done") jobs = jobs.filter((j) => ["done", "cancelled"].includes(j.status));
    if (tab === "today") jobs = jobs.filter((j) => j.status !== "cancelled" && j.status !== "done" && j.scheduled_start && new Date(j.scheduled_start) >= start && new Date(j.scheduled_start) < end);
    if (tab === "upcoming") jobs = jobs.filter((j) => j.scheduled_start && new Date(j.scheduled_start) >= end && !["cancelled", "done"].includes(j.status));
    if (query) jobs = jobs.filter((j) => matches(j, query));
    return sortJobs(jobs, tab);
  }

  const supabase = await supabaseServer();
  let req = supabase.from("jobs").select("company_id, " + JOB_SELECT).eq("company_id", ctx.company.id).limit(200);
  if (tab === "open") req = req.in("status", ["new", "scheduled", "dispatched"]);
  if (tab === "done") req = req.in("status", ["done", "cancelled"]);
  if (tab === "today") req = req.in("status", ["scheduled", "dispatched"]).gte("scheduled_start", start.toISOString()).lt("scheduled_start", end.toISOString());
  if (tab === "upcoming") req = req.in("status", ["scheduled", "dispatched"]).gte("scheduled_start", end.toISOString());
  if (query) req = req.or(`summary.ilike.%${query}%,address.ilike.%${query}%`);
  const { data } = await req.order("created_at", { ascending: false }).throwOnError();
  return sortJobs(shopRows<Job>(ctx, data), tab);
}

function sortJobs(jobs: Job[], tab: JobTab): Job[] {
  if (tab === "done") return [...jobs].sort((a, b) => (b.scheduled_start ?? b.created_at).localeCompare(a.scheduled_start ?? a.created_at));
  // Call-back-now jobs first, then by time.
  return [...jobs].sort((a, b) => {
    if (!a.scheduled_start && b.scheduled_start) return -1;
    if (a.scheduled_start && !b.scheduled_start) return 1;
    if (!a.scheduled_start && !b.scheduled_start) return b.created_at.localeCompare(a.created_at);
    return a.scheduled_start!.localeCompare(b.scheduled_start!);
  });
}

export async function getJob(ctx: Ctx, id: string): Promise<{ job: Job; calls: Call[]; threads: Thread[]; texts: CustomerText[] } | null> {
  if (ctx.preview) {
    const d = previewData();
    const job = d.jobs.find((j) => j.id === id);
    if (!job) return null;
    return { job, calls: d.calls.filter((c) => c.job_id === id), threads: d.threads.filter((t) => t.job_id === id), texts: d.texts.filter((t) => t.job_id === id) };
  }
  const supabase = await supabaseServer();
  const { data: job } = await supabase.from("jobs").select(JOB_SELECT).eq("company_id", ctx.company.id).eq("id", id).maybeSingle().throwOnError();
  if (!job) return null;
  const [{ data: calls }, { data: threads }, { data: texts }] = await Promise.all([
    supabase.from("calls").select("*").eq("company_id", ctx.company.id).eq("job_id", id).order("created_at").throwOnError(),
    supabase
      .from("email_threads")
      .select("id, subject, status, job_id, updated_at, customer:customers(id, name, phone, email), messages:email_messages(direction, from_email, body, created_at)").eq("company_id", ctx.company.id)
      .eq("job_id", id).throwOnError(),
    supabase.from("customer_texts").select("kind, body, created_at").eq("company_id", ctx.company.id).eq("job_id", id).order("created_at").throwOnError(),
  ]);
  return {
    job: job as unknown as Job,
    calls: (calls ?? []) as Call[],
    threads: ((threads ?? []) as unknown as Thread[]).map(sortMessages),
    texts: (texts ?? []) as CustomerText[],
  };
}

function sortMessages(t: Thread): Thread {
  return { ...t, messages: [...(t.messages ?? [])].sort((a, b) => a.created_at.localeCompare(b.created_at)) };
}

export async function listCalls(ctx: Ctx, filter: "all" | "jobs" | "messages"): Promise<Call[]> {
  let calls: Call[];
  if (ctx.preview) {
    calls = previewData().calls;
  } else {
    const supabase = await supabaseServer();
    const { data } = await supabase.from("calls").select("*").eq("company_id", ctx.company.id).order("created_at", { ascending: false }).limit(200).throwOnError();
    calls = shopRows<Call>(ctx, data);
  }
  if (filter === "jobs") return calls.filter((c) => c.job_id);
  if (filter === "messages") return calls.filter((c) => !c.job_id);
  return calls;
}

export async function listThreads(ctx: Ctx, filter: "attention" | "all"): Promise<Thread[]> {
  let threads: Thread[];
  if (ctx.preview) {
    threads = previewData().threads;
  } else {
    const supabase = await supabaseServer();
    let query = supabase
      .from("email_threads")
      .select("company_id, id, subject, status, job_id, updated_at, customer:customers(id, name, phone, email), messages:email_messages(direction, from_email, body, created_at)").eq("company_id", ctx.company.id);
    if (filter === "attention") query = query.eq("status", "needs_human");
    const { data } = await query.order("updated_at", { ascending: false })
      .limit(200).throwOnError();
    threads = shopRows<Thread>(ctx, data).map(sortMessages);
  }
  threads = [...threads].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return filter === "attention" ? threads.filter((t) => t.status === "needs_human") : threads;
}

export async function getThread(ctx: Ctx, id: string): Promise<Thread | null> {
  if (ctx.preview) return previewData().threads.find((t) => t.id === id) ?? null;
  const supabase = await supabaseServer();
  const { data } = await supabase
    .from("email_threads")
    .select("id, subject, status, job_id, updated_at, customer:customers(id, name, phone, email), messages:email_messages(direction, from_email, body, created_at)").eq("company_id", ctx.company.id)
    .eq("id", id)
    .maybeSingle().throwOnError();
  return data ? sortMessages(data as unknown as Thread) : null;
}

export async function listCustomers(ctx: Ctx, q?: string): Promise<CustomerSummary[]> {
  const query = cleanQuery(q).toLowerCase();
  let rows: CustomerSummary[];
  if (ctx.preview) {
    rows = previewData().customers;
  } else {
    const supabase = await supabaseServer();
    let req = supabase.from("customers").select("company_id, id, name, phone, email, created_at, jobs(company_id, customer_id, created_at)").eq("company_id", ctx.company.id).limit(500);
    if (query) req = req.or(`name.ilike.%${query}%,phone.ilike.%${query}%,email.ilike.%${query}%`);
    const { data } = await req.order("created_at", { ascending: false }).throwOnError();
    type Result = Omit<CustomerSummary, "job_count" | "last_job_at"> & { jobs: unknown };
    rows = shopRows<Result>(ctx, data).map((c) => {
      const visits = shopRows<{ customer_id: string; created_at: string }>(ctx, c.jobs);
      if (!c.id || visits.some(j => j.customer_id !== c.id || !Number.isFinite(Date.parse(j.created_at))))
        throw new Error("Could not verify customer history");
      const jobs = visits.map(j => j.created_at).sort((a,b) => Date.parse(a) - Date.parse(b));
      return { id: c.id, name: c.name, phone: c.phone, email: c.email, created_at: c.created_at, job_count: jobs.length, last_job_at: jobs.pop() ?? null };
    });
  }
  if (query && ctx.preview) {
    rows = rows.filter((c) => [c.name, c.phone, c.email].filter(Boolean).join(" ").toLowerCase().includes(query));
  }
  return [...rows].sort((a, b) => (b.last_job_at ?? b.created_at).localeCompare(a.last_job_at ?? a.created_at));
}

export async function getCustomer(ctx: Ctx, id: string): Promise<{ customer: CustomerSummary; jobs: Job[]; calls: Call[]; threads: Thread[] } | null> {
  if (ctx.preview) {
    const d = previewData();
    const customer = d.customers.find((c) => c.id === id);
    if (!customer) return null;
    const jobs = d.jobs.filter((j) => j.customer?.id === id);
    return {
      customer,
      jobs,
      calls: d.calls.filter((c) => jobs.some(j => j.id === c.job_id)),
      threads: d.threads.filter((t) => t.customer?.id === id),
    };
  }
  const supabase = await supabaseServer();
  const { data: c } = await supabase.from("customers").select("id, name, phone, email, created_at").eq("company_id", ctx.company.id).eq("id", id).maybeSingle().throwOnError();
  if (!c) return null;
  const [{ data: jobs }, { data: threads }] = await Promise.all([
    supabase.from("jobs").select(JOB_SELECT).eq("company_id", ctx.company.id).eq("customer_id", id).order("created_at", { ascending: false }).throwOnError(),
    supabase
      .from("email_threads")
      .select("id, subject, status, job_id, updated_at, customer:customers(id, name, phone, email), messages:email_messages(direction, from_email, body, created_at)").eq("company_id", ctx.company.id)
      .eq("customer_id", id).throwOnError(),
  ]);
  const jobList = (jobs ?? []) as unknown as Job[];
  // A phone number may be shared by multiple customers.
  const { data: calls } = jobList.length
    ? await supabase.from("calls").select("*").eq("company_id", ctx.company.id)
        .in("job_id", jobList.map(j => j.id)).order("created_at", { ascending: false }).throwOnError()
    : { data: [] };
  return {
    customer: { ...c, job_count: jobList.length, last_job_at: jobList[0]?.created_at ?? null },
    jobs: jobList,
    calls: (calls ?? []) as Call[],
    threads: ((threads ?? []) as unknown as Thread[]).map(sortMessages),
  };
}

export async function listWorkers(ctx: Ctx, includeInactive = true): Promise<WorkerRef[]> {
  if (ctx.preview) return PREVIEW_WORKERS;
  const supabase = await supabaseServer();
  let req = supabase.from("workers").select("company_id, id, name, phone, active").eq("company_id", ctx.company.id).order("created_at");
  if (!includeInactive) req = req.eq("active", true);
  const { data } = await req.throwOnError();
  return shopRows<WorkerRef>(ctx, data);
}

export async function getUsage(ctx: Ctx): Promise<Usage> {
  if (ctx.preview) {
    const plan = getPlan(ctx.company.plan);
    const periodStart = new Date(ctx.company.current_period_start);
    const used = 312;
    return {
      periodStart,
      periodEnd: addDays(periodStart, 30),
      used,
      included: plan.includedMinutes,
      percent: Math.round((used / plan.includedMinutes) * 100),
      overage: Math.max(0, used - plan.includedMinutes),
    };
  }
  return usageSummary(ctx.company, await supabaseServer());
}

export interface Overview {
  callsToday: number | null;
  jobsBookedToday: number | null;
  openEmergencies: number;
  needsCallback: Job[];
  emailsNeedingReply: Thread[] | null;
  todaysJobs: Job[] | null;
  usage: Usage | null;
  setup: { label: string; done: boolean; href: string }[];
  week: { calls: number | null; afterHours: number | null; booked: number | null; emergencies: number | null };
}

// A cleared inbox can still have a history. Only request a count for the active shop.
async function emailSetup(ctx: Ctx): Promise<boolean | null> {
  if (!getPlan(ctx.company.plan).features.email) return false;
  if (ctx.preview) return true;
  try {
    const db = await supabaseServer();
    const { count, error } = await db.from("email_threads")
      .select("id", { count: "exact", head: true }).eq("company_id", ctx.company.id);
    if (error || typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) return null;
    return count > 0;
  } catch {
    return null;
  }
}

function setupSteps(c: Company, calls: Call[] | null, workers: WorkerRef[] | null, email: boolean | null): Overview["setup"] {
  const features = getPlan(c.plan).features;
  const hasLine = /^\+1[2-9]\d{2}[2-9]\d{6}$/.test(c.ai_phone_number?.trim() ?? "");
  const openDays = Object.entries(c.business_hours ?? {}).filter(([, hours]) => hours !== null);
  const hasHours = openDays.length > 0 && openDays.every(([key, hours]) =>
    /^(mon|tue|wed|thu|fri|sat|sun)$/.test(key) && Array.isArray(hours) && hours.length === 2 && /^([01]\d|2[0-3]):[0-5]\d$/.test(hours[0]) &&
    /^([01]\d|2[0-3]):[0-5]\d$/.test(hours[1]) && hours[0] < hours[1]);
  const steps = [
    { label: "Add your business hours", done: hasHours, href: "/dashboard/settings#hours" },
    { label: "Fill in your shop profile", done: !!(c.services_offered?.trim() || c.pricing_policy?.trim()), href: "/dashboard/profile" },
  ];
  if (features.jobCardsToCrew) {
    steps.push({ label: workers === null ? "Crew status unavailable. Check your crew" : "Add an active crew member", done: workers?.some(w => w.active === true) ?? false, href: "/dashboard/crew" });
  }
  steps.push(
    { label: "Get your Ringer number", done: hasLine, href: "/dashboard/settings#phone" },
    { label: calls === null ? "Call status unavailable. Check recent calls" : "Receive a call report", done: hasLine && calls !== null && calls.some(call =>
      !!call.ended_reason?.trim() || (typeof call.duration_seconds === "number" && Number.isFinite(call.duration_seconds) && call.duration_seconds > 0)),
      href: hasLine ? "/dashboard/calls" : "/dashboard/settings#phone" },
  );
  if (features.email) steps.push({
    label: email === null ? "Email status unavailable. Check your inbox" : "Receive your first email thread",
    done: email === true, href: email === null ? "/dashboard/inbox" : "/dashboard/settings#email",
  });
  // Match emergency routing precedence. A configured number does not prove delivery.
  const oncall = c.oncall_phone?.trim();
  const contact = oncall || c.owner_phone?.trim();
  steps.push({
    label: "Add an emergency contact number",
    done: /^\+1[2-9]\d{2}[2-9]\d{6}$/.test(contact ?? "") && contact !== c.ai_phone_number?.trim(),
    href: oncall ? "/dashboard/settings#oncall" : "/dashboard/settings#owner",
  });
  return steps;
}

export async function getOverview(ctx: Ctx): Promise<Overview> {
  const [start, end] = todayRange(ctx.company.timezone);
  const inToday = (iso: string | null) => !!iso && new Date(iso) >= start && new Date(iso) < end;

  const [openJobs, todaysJobs, calls, threads, workers, usage, email] = await Promise.all([
    listJobs(ctx, "open"),
    listJobs(ctx, "today").catch(() => null),
    listCalls(ctx, "all").catch(() => null),
    listThreads(ctx, "attention").catch(() => null),
    getPlan(ctx.company.plan).features.jobCardsToCrew ? listWorkers(ctx, false).catch(() => null) : [],
    getUsage(ctx).catch(() => null),
    emailSetup(ctx),
  ]);

  const c = ctx.company;
  const weekAgo = Date.now() - 7 * 24 * 3600_000;
  const weekCalls = calls?.filter((k) => new Date(k.created_at).getTime() >= weekAgo);
  const history = ctx.preview ? [] : await listJobs(ctx, "done").catch(() => null);
  const allJobs = ctx.preview ? previewData().jobs : history === null ? null : [...openJobs, ...history];
  const weekJobs = allJobs?.filter((j) => new Date(j.created_at).getTime() >= weekAgo);

  return {
    week: {
      calls: weekCalls?.length ?? null,
      afterHours: weekCalls?.filter((k) => isAfterHours(k.created_at, c.timezone, c.business_hours)).length ?? null,
      booked: weekJobs?.filter((j) => j.status !== "cancelled" && j.scheduled_start).length ?? null,
      emergencies: weekJobs?.filter((j) => j.urgency === "emergency").length ?? null,
    },
    callsToday: calls?.filter((k) => inToday(k.created_at)).length ?? null,
    jobsBookedToday: allJobs?.filter((j) => j.status !== "cancelled" && inToday(j.created_at)).length ?? null,
    openEmergencies: openJobs.filter((j) => j.urgency === "emergency").length,
    needsCallback: openJobs.filter((j) => !j.scheduled_start && j.status === "new"),
    emailsNeedingReply: threads,
    todaysJobs: todaysJobs?.filter((j) => j.status !== "cancelled") ?? null,
    usage,
    setup: setupSteps(c, calls, workers, email),
  };
}

/** Server actions call this first: demo mode never writes anything. */
export function blockInPreview(ctx: Ctx, back: string): void {
  if (ctx.preview) redirect(`${back}${back.includes("?") ? "&" : "?"}demo=1`);
}

export async function emergencyDeliveryChecks(ctx: Ctx): Promise<string[] | null> {
  if (ctx.preview || ctx.company.is_demo) return [];
  try {
    const db = await supabaseServer();
    const { data, error } = await db.from("notification_outbox")
      .select("company_id,job_id,jobs!inner(id,status,company_id)")
      .eq("company_id", ctx.company.id).eq("jobs.company_id", ctx.company.id)
      .in("jobs.status", ["new", "scheduled"]).eq("emergency", true).eq("kind", "dispatch")
      .in("status", ["unknown", "exhausted", "pending", "sending", "accepted"])
      .order("created_at").limit(20);
    if (error || !Array.isArray(data)) return null;
    const ids = new Set<string>();
    for (const row of data) {
      const job = Array.isArray(row?.jobs) ? (row.jobs.length === 1 ? row.jobs[0] : null) : row?.jobs;
      if (typeof row?.job_id !== "string" || !row.job_id.trim() || row.company_id !== ctx.company.id ||
          job?.company_id !== ctx.company.id || job.id !== row.job_id ||
          !["new","scheduled"].includes(job.status)) return null;
      ids.add(row.job_id);
    }
    return [...ids];
  } catch {
    return null;
  }
}
