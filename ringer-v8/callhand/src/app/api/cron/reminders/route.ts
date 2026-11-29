import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { cronAuthorized } from "@/lib/cron";
import { sendCustomerText, type TextCompany } from "@/lib/customer-texts";
import { isServiceActive } from "@/lib/plans";

/**
 * Runs hourly. Texts a reminder to customers whose appointment starts
 * 20 to 28 hours from now. The customer_texts unique index makes sure each
 * appointment time gets one reminder, even though windows overlap.
 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const db = supabaseAdmin();
  const from = new Date(Date.now() + 20 * 3600_000).toISOString();
  const to = new Date(Date.now() + 28 * 3600_000).toISOString();

  const { data: jobs } = await db
    .from("jobs")
    .select("id, company_id, scheduled_start, address, customer:customers(name, phone)")
    .eq("status", "scheduled")
    .gte("scheduled_start", from)
    .lt("scheduled_start", to)
    .limit(1000);
  if (!jobs?.length) return NextResponse.json({ sent: 0 });

  const companyIds = [...new Set(jobs.map((j) => j.company_id))];
  const { data: companies } = await db.from("companies").select("*").in("id", companyIds);
  const byId = new Map((companies ?? []).map((c) => [c.id, c]));

  let sent = 0;
  for (const raw of jobs) {
    const j = raw as unknown as {
      id: string; company_id: string; scheduled_start: string; address: string | null;
      customer: { name: string | null; phone: string | null } | null;
    };
    const c = byId.get(j.company_id);
    if (!c || !isServiceActive(c.subscription_status)) continue;
    const ok = await sendCustomerText(c as TextCompany, "reminder", {
      id: j.id,
      scheduled_start: j.scheduled_start,
      address: j.address,
      customerName: j.customer?.name ?? null,
      customerPhone: j.customer?.phone ?? null,
    });
    if (ok) sent++;
  }
  return NextResponse.json({ sent });
}
