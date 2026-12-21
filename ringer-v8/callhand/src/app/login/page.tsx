import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { APP_NAME } from "@/lib/env";

// The email being signed in is kept in a short-lived cookie (not the URL) between the two steps.
const EMAIL_COOKIE = "ringer_login_email";

async function sendLink(formData: FormData) {
  "use server";
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!email) redirect("/login?error=Enter your email");
  const supabase = await supabaseServer();
  const result = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: `${process.env.NEXT_PUBLIC_APP_URL}/auth/callback` },
  }).catch(() => null);
  if (!result) redirect("/login?error=send");
  const { error } = result;
  // A double tap sends two requests; the second hits Supabase's 60-second per-user limit.
  // The first code is already on its way, so go to the code screen instead of showing an error.
  const alreadySent = error && (error.code === "over_email_send_rate_limit" || /only request this after/i.test(error.message));
  if (error && !alreadySent) redirect("/login?error=send");
  const jar = await cookies();
  jar.set(EMAIL_COOKIE, email, { httpOnly: true, secure: true, sameSite: "lax", path: "/login", maxAge: 60 * 60 });
  redirect("/login?sent=1");
}

async function verifyCode(formData: FormData) {
  "use server";
  const jar = await cookies();
  const email = jar.get(EMAIL_COOKIE)?.value;
  if (!email) redirect("/login?error=Enter your email to get a new code");
  const token = String(formData.get("code") ?? "").replace(/\D/g, "");
  if (token.length < 6) redirect("/login?sent=1&error=Enter the code from the email");
  const supabase = await supabaseServer();
  const verified = await supabase.auth.verifyOtp({ email, token, type: "email" }).catch(() => null);
  if (!verified || verified.error || !verified.data?.session) redirect("/login?sent=1&error=verify");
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
  const sp = await searchParams;
  const jar = await cookies();
  const pendingEmail = jar.get(EMAIL_COOKIE)?.value;
  const showCode = Boolean(sp.sent && pendingEmail);
  const message = sp.error === "link" ? "That sign-in link didn’t work. Request a new code."
    : sp.error === "send" ? "We couldn’t send a code right now. Check your email address and try again."
    : sp.error === "verify" ? "We couldn’t verify the code. Check it or request a new one."
    : sp.error ? (showCode ? "Enter the code from your email." : "Enter your email to get a new code.") : null;

  return (
    <main className="wrap" style={{ maxWidth: 420, paddingTop: 80 }}>
      <div className="card stack">
        <h1>{APP_NAME}</h1>
        {showCode ? (
          <>
            <p>
              We emailed a sign-in code to <strong style={{ overflowWrap: "anywhere" }}>{pendingEmail}</strong>. Type it below, or tap the link in the email.
            </p>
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
              {message && <p role="alert" style={{ color: "var(--emergency)" }}>{message}</p>}
            </form>
            <form action={startOver}>
              <button className="btn secondary" style={{ whiteSpace: "normal" }} type="submit">Use a different email or send a new code</button>
            </form>
          </>
        ) : (
          <form action={sendLink} className="stack">
            <div>
              <label htmlFor="email">Work email</label>
              <input id="email" name="email" type="email" required autoComplete="email" />
            </div>
            <button className="btn" type="submit">Email me a sign-in code</button>
            {message && <p role="alert" style={{ color: "var(--emergency)" }}>{message}</p>}
          </form>
        )}
      </div>
    </main>
  );
}
