import { linkMessage, previewState, testLogin } from "@/lib/preview-login";
import LinkError from "./LinkError";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { APP_NAME } from "@/lib/env";

// The email being signed in is kept in a short-lived cookie (not the URL) between the two steps.
const EMAIL_COOKIE = "ringer_login_email";

async function checkLogin() {
  const state = previewState((await headers()).get("host"));
  if (state !== "normal" && state !== "test") redirect("/login");
}

async function sendLink(formData: FormData) {
  "use server";
  await checkLogin();
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!email) redirect("/login?error=Enter your email");
  const supabase = await supabaseServer();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: `${process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "")}/auth/callback` },
  });
  if (error) {
    const reason = error.status === 429 || /only request this after/i.test(error.message)
      ? linkMessage("over_email_send_rate_limit")
      : "We couldn't send a sign-in email. Check your address and try again.";
    redirect("/login?error=" + encodeURIComponent(reason));
  }
  const jar = await cookies();
  jar.set(EMAIL_COOKIE, email, { httpOnly: true, secure: true, sameSite: "lax", path: "/login", maxAge: 60 * 60 });
  redirect("/login?sent=1");
}

async function verifyCode(formData: FormData) {
  "use server";
  const jar = await cookies();
  await checkLogin();
  const email = jar.get(EMAIL_COOKIE)?.value;
  if (!email) redirect("/login?error=Enter your email to get a new code");
  const token = String(formData.get("code") ?? "").replace(/\D/g, "");
  if (token.length < 6) redirect("/login?sent=1&error=Enter the code from the email");
  const supabase = await supabaseServer();
  const { error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
  if (error) redirect(`/login?sent=1&error=${encodeURIComponent("That code didn't work. Check it, or send a new one.")}`);
  jar.delete({ name: EMAIL_COOKIE, path: "/login" });
  redirect("/dashboard");
}

async function startOver() {
  "use server";
  const jar = await cookies();
  jar.delete({ name: EMAIL_COOKIE, path: "/login" });
  redirect("/login");
}

export default async function Login({ searchParams }: { searchParams: Promise<{ sent?: string; error?: string }> }) {
  const state = previewState((await headers()).get("host"));
  if (state !== "normal" && state !== "test") {
    const reason = {
      database: "NEXT_PUBLIC_SUPABASE_URL does not match Ringer-Test.",
      site: "NEXT_PUBLIC_APP_URL does not match the test branch.",
      samples: "Sample dashboard mode is enabled. Disable DASHBOARD_PREVIEW for this test.",
      alias: "Open the test branch to sign in.",
    }[state];
    return <main className="wrap" style={{ maxWidth: 480, paddingTop: 80 }}>
      <div className="card stack"><h1>Preview setup required</h1><p>{reason}</p>
      {state === "alias" ? <a href={testLogin}>Open Ringer-Test</a> :
        <p>Check the branch settings in Vercel before signing in.</p>}</div>
    </main>;
  }
  const sp = await searchParams;
  const jar = await cookies();
  const pendingEmail = jar.get(EMAIL_COOKIE)?.value;
  const showCode = Boolean(sp.sent && pendingEmail);

  return (
    <main className="wrap" style={{ maxWidth: 420, paddingTop: 80 }}>
      <div className="card stack">
        <h1>{state === "test" ? "Ringer-Test" : APP_NAME}</h1>
        {state === "test" && <small>Test database · Use sample customer details only</small>}
        <LinkError />
        {showCode ? (
          <>
            <p>
              Check <strong>{pendingEmail}</strong>. Open the newest sign-in link in this same browser. If your email includes a code, you can enter it below instead.
            </p>
            <a href="/dashboard">I opened the link — check my sign-in</a>
            <form action={verifyCode} className="stack">
              <div>
                <label htmlFor="code">Sign-in code</label>
                <input
                  id="code"
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9 ]*"
                  maxLength={10}
                  required
                  autoFocus
                  style={{ fontSize: 22, letterSpacing: 4 }}
                />
              </div>
              <button className="btn" type="submit">Sign in</button>
              {sp.error && <p style={{ color: "var(--emergency)" }}>{sp.error}</p>}
            </form>
            <form action={startOver}>
              <button className="btn secondary" type="submit">Use a different email or send a new code</button>
            </form>
          </>
        ) : (
          <form action={sendLink} className="stack">
            <div>
              <label htmlFor="email">Work email</label>
              <input id="email" name="email" type="email" required autoComplete="email" />
            </div>
            <button className="btn" type="submit">Send sign-in email</button>
            {sp.error && <p style={{ color: "var(--emergency)" }}>{sp.error}</p>}
          </form>
        )}
      </div>
    </main>
  );
}
