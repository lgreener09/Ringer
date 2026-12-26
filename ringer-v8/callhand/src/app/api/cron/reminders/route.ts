import { shopCalendar } from "@/lib/voice/calendar";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { cronAuthorized, cronProductionMessagingAllowed } from "@/lib/cron";
import { sendCustomerText, type TextCompany } from "@/lib/customer-texts";
import { getPlan, isServiceActive } from "@/lib/plans";
import { smsConfigured } from "@/lib/notify";

/** Run daily at 17:05 UTC; select tomorrow for each shop's local timezone. */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!cronProductionMessagingAllowed()) return NextResponse.json({ skipped: "non_production" });
  if (!smsConfigured()) return NextResponse.json({ error: "SMS unavailable" }, { status: 503 });
  try {
    const db = supabaseAdmin();
    const now = new Date();
    const from = now.toISOString();
    const to = new Date(now.getTime() + 50 * 3600_000).toISOString();
    const totals = { accepted: 0, notConfirmed: 0, failed: 0, skipped: 0 };

    const { data: jobs, count: jobCount, error: jobError } = await db.from("jobs")
      .select("id, company_id, scheduled_start, address, customer:customers(company_id, name, phone)", { count: "exact" })
      .eq("status", "scheduled").gte("scheduled_start", from).lt("scheduled_start", to).limit(1000);
    if (jobError || !Array.isArray(jobs) || jobCount !== jobs.length) {
      return NextResponse.json({ error: "Incomplete schedule lookup" }, { status: 503 });
    }
    if (!jobs.length) return NextResponse.json(totals);

    const companyIds = [...new Set(jobs.map(j => j.company_id))];
    const { data: companies, count: companyCount, error: companyError } = await db.from("companies")
      .select("id,name,plan,timezone,trade_pack,ai_phone_number,is_demo,text_reminders,subscription_status", { count: "exact" })
      .in("id", companyIds);
    if (companyError || !Array.isArray(companies) || companyCount !== companies.length || companies.length !== companyIds.length) {
      return NextResponse.json({ error: "Incomplete shop lookup" }, { status: 503 });
    }
    const byId = new Map(companies.map(c => [c.id, c]));

    for (const raw of jobs) {
      const j = raw as unknown as {
        id: string; company_id: string; scheduled_start: string; address: string | null;
        customer: { company_id: string; name: string | null; phone: string | null } | null;
      };
      const c = byId.get(j.company_id);
      if (!c) { totals.failed++; continue; }
      if (c.is_demo || !j.scheduled_start || !isServiceActive(c.subscription_status) ||
          !getPlan(c.plan).features.customerTexts || c.text_reminders === false) { totals.skipped++; continue; }
      if (!j.customer || j.customer.company_id !== j.company_id) { totals.failed++; continue; }
      if (!j.customer.phone) { totals.skipped++; continue; }
      try {
        const tomorrow = shopCalendar(c.timezone, now).days[1].key;
        if (shopCalendar(c.timezone, new Date(j.scheduled_start)).days[0].key !== tomorrow) {
          totals.skipped++; continue;
        }
        // Existing insert-first sender dedupes by job and appointment time.
        // Its false result is ambiguous (duplicate, configuration or failed send),
        // not confirmed delivery and not safe to retry automatically.
        const ok = await sendCustomerText(c as TextCompany, "reminder", {
          id: j.id, scheduled_start: j.scheduled_start, address: j.address,
          customerName: j.customer.name, customerPhone: j.customer.phone,
        });
        if (ok) totals.accepted++;
        else totals.notConfirmed++;
      } catch {
        totals.failed++;
      }
    }
    return NextResponse.json(totals, { status: totals.failed ? 503 : 200 });
  } catch {
    return NextResponse.json({ error: "Reminder processing unavailable" }, { status: 503 });
  }
}
