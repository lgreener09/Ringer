import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { linkMessage } from "@/lib/preview-login";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  function finish(path: string) {
    const res = NextResponse.redirect(new URL(path, url.origin), 303);
    res.headers.set("Cache-Control", "private, no-store");
    res.headers.set("Referrer-Policy", "no-referrer");
    return res;
  }
  const fail = (reason?: string) => finish("/login?error=" + encodeURIComponent(linkMessage(reason)));
  if (!code) return fail(url.searchParams.get("error_code") || undefined);
  const supabase = await supabaseServer();
  try {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (error || !data.session) {
      // An already authenticated browser may have reopened a consumed link.
      if ((await supabase.auth.getUser()).data.user) return finish("/dashboard");
      return fail(error?.name === "AuthPKCECodeVerifierMissingError" ? "missing_verifier" : error?.code);
    }
    return finish("/dashboard");
  } catch {
    return fail();
  }
}
