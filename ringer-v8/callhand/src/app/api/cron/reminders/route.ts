import { shopCalendar } from "@/lib/voice/calendar";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { cronAuthorized } from "@/lib/cron";
import { sendCustomerText, type TextCompany } from "@/lib/customer-texts";
import { isServiceActive } from "@/lib/plans";

/**
 * Run once daily at 17:05 UTC. Select tomorrow in each shop's timezone,
 * including short and long days around daylight saving transitions.
 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const db = supabaseAdmin();
  const now = new Date();
  const from = now.toISOString();
  const to = new Date(now.getTime() + 50 * 3600_000).toISOString();

  const schedule = await Promise.resolve().then(() => db
    .from("jobs")
    .select("id, company_id, scheduled_start, address, customer:customers(company_id, name, phone)", { count: "exact" })
    .eq("status", "scheduled")
    .gte("scheduled_start", from)
    .lt("scheduled_start", to)
    .limit(1000)).catch(() => null);
  const jobs = schedule?.data;
  if (!schedule || schedule.error || !Array.isArray(jobs) || schedule.count == null ||
      !Number.isSafeInteger(schedule.count) || schedule.count < jobs.length ||
      jobs.some(j => typeof j?.id !== "string" || !j.id || j.id.trim() !== j.id ||
        typeof j.company_id !== "string" || !j.company_id || j.company_id.trim() !== j.company_id))
    return NextResponse.json({ error: "Schedule unavailable" }, { status: 503 });
  const missing = schedule.count - jobs.length;
  if (!jobs.length) return missing
    ? NextResponse.json({ error: "Schedule incomplete" }, { status: 503 })
    : NextResponse.json({ sent: 0 });

  const companyIds = [...new Set(jobs.map(j => j.company_id))];
  const shops = await Promise.resolve().then(() => db.from("companies").select("*").in("id", companyIds)).catch(() => null);
  const companies = shops?.data;
  if (shops?.error || !Array.isArray(companies) ||
      companies.some(c => !companyIds.includes(c?.id) || typeof c.is_demo !== "boolean") ||
      new Set(companies.map(c => c.id)).size !== companies.length)
    return NextResponse.json({ error: "Shops unavailable" }, { status: 503 });
  const byId = new Map(companies.map(c => [c.id, c]));
  // Do not pick a recipient or time from conflicting copies of a visit.
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const job of jobs) {
    if (seen.has(job.id)) duplicates.add(job.id);
    seen.add(job.id);
  }

  let sent = 0;
  let failed = missing;
  for (const raw of jobs) {
    const j = raw as unknown as {
      id: string; company_id: string; scheduled_start: string; address: string | null;
      customer: { company_id: string; name: string | null; phone: string | null } | null;
    };
    const c = byId.get(j.company_id);
    if (!c || duplicates.has(j.id)) {
      failed++;
      continue;
    }
    if (c.is_demo || !isServiceActive(c.subscription_status)) continue;
    if (!j.customer || j.customer.company_id !== j.company_id) {
      failed++;
      continue;
    }
    try {
      // Postgres returns an explicit offset. Do not infer a local day from the server clock.
      const stamp = j.scheduled_start;
      if (typeof stamp !== "string" || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:Z|[+-]\d\d:\d\d)$/.test(stamp) ||
          new Date(stamp.slice(0,10) + "T00:00:00Z").toISOString().slice(0,10) !== stamp.slice(0,10) ||
          typeof c.timezone !== "string" || !c.timezone.trim()) {
        failed++;
        continue;
      }
      const tomorrow = shopCalendar(c.timezone, now).days[1].key;
      if (shopCalendar(c.timezone, new Date(j.scheduled_start)).days[0].key !== tomorrow) continue;
      const ok = await sendCustomerText(c as TextCompany, "reminder", {
        id: j.id,
        scheduled_start: j.scheduled_start,
        address: j.address,
        customerName: j.customer?.name ?? null,
        customerPhone: j.customer?.phone ?? null,
      });
      if (ok) sent++;
    } catch {
      failed++;
    }
  }
  return NextResponse.json({ sent, failed }, { status: failed ? 503 : 200 });
}
