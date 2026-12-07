import { NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase/server";

/**
 * Sign-in / confirm-email links land here. Unlike the code exchange in /auth/callback,
 * verifying a token_hash works in any browser, so links opened from the Gmail app
 * (or a different phone/computer) still sign the person in.
 * Email templates in Supabase must link to:
 *   {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const tokenHash = url.searchParams.get("token_hash");
  const type = (url.searchParams.get("type") ?? "email") as EmailOtpType;

  if (tokenHash) {
    const supabase = await supabaseServer();
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (!error) return NextResponse.redirect(new URL("/dashboard", url.origin));
    console.error("verifyOtp failed", error);
  }
  return NextResponse.redirect(
    new URL(`/login?error=${encodeURIComponent("That sign-in link expired or was already used. Send a new one.")}`, url.origin),
  );
}
