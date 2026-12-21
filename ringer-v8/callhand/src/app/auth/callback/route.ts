import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const retry = () => NextResponse.redirect(new URL("/login?error=link", url.origin));
  if (!code || url.searchParams.has("error")) return retry();
  try {
    const supabase = await supabaseServer();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (error || !data?.session) return retry();
  } catch {
    return retry();
  }
  return NextResponse.redirect(new URL("/dashboard", url.origin));
}
