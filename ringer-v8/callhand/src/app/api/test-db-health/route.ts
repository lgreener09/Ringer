import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Read-only, test-branch-only database connectivity check.
 * Never returns credentials, table contents, row counts or project identifiers.
 * Fails closed if this route is accidentally deployed with production credentials.
 */
export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  const expectedUrl = "https://hciqazmsvjjtupcshmvf.supabase.co";
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (process.env.VERCEL_ENV !== "preview" || url !== expectedUrl || !key) {
    return NextResponse.json({ status: "configuration_mismatch" }, { status: 503, headers });
  }

  try {
    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error } = await db.from("companies").select("id", { head: true, count: "exact" }).limit(1);
    if (error) return NextResponse.json({ status: "database_unavailable" }, { status: 503, headers });
    return NextResponse.json({ status: "ok", database: "ringer-test" }, { headers });
  } catch {
    return NextResponse.json({ status: "database_unavailable" }, { status: 503, headers });
  }
}
