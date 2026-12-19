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

  const { data: jobs, error: jobError } = await db
    .from("jobs")
    .select("id, company_id, scheduled_start, address, customer:customers(company_id, name, phone)")
    .eq("status", "scheduled")
    .gte("scheduled_start", from)
    .lt("scheduled_start", to)
    .limit(1000);
  if (jobError) return NextResponse.json({ error: "Schedule unavailable" }, { status: 503 });
  if (!jobs?.length) return NextResponse.json({ sent: 0 });

  const companyIds = [...new Set(jobs.map((j) => j.company_id))];
  const { data: companies, error: companyError } = await db.from("companies").select("*").in("id", companyIds);
  if (companyError) return NextResponse.json({ error: "Shops unavailable" }, { status: 503 });
  const byId = new Map((companies ?? []).map((c) => [c.id, c]));

  let sent = 0;
  let failed = 0;
  for (const raw of jobs) {
    const j = raw as unknown as {
      id: string; company_id: string; scheduled_start: string; address: string | null;
      customer: { company_id: string; name: string | null; phone: string | null } | null;
    };
    const c = byId.get(j.company_id);
    if (!c || c.is_demo || !j.scheduled_start || !isServiceActive(c.subscription_status)) continue;
    if (!j.customer || j.customer.company_id !== j.company_id) {
      failed++;
      continue;
    }
    try {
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
