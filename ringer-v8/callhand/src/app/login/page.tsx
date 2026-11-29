import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { APP_NAME } from "@/lib/env";

async function sendLink(formData: FormData) {
  "use server";
  const email = String(formData.get("email") ?? "").trim();
  if (!email) redirect("/login?error=Enter your email");
  const supabase = await supabaseServer();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: `${process.env.NEXT_PUBLIC_APP_URL}/auth/callback` },
  });
  if (error) redirect(`/login?error=${encodeURIComponent(error.message)}`);
  redirect("/login?sent=1");
}

export default async function Login({ searchParams }: { searchParams: Promise<{ sent?: string; error?: string }> }) {
  const sp = await searchParams;
  return (
    <main className="wrap" style={{ maxWidth: 420, paddingTop: 80 }}>
      <div className="card stack">
        <h1>{APP_NAME}</h1>
        {sp.sent ? (
          <p>Check your email for a sign-in link.</p>
        ) : (
          <form action={sendLink} className="stack">
            <div>
              <label htmlFor="email">Work email</label>
              <input id="email" name="email" type="email" required autoComplete="email" />
            </div>
            <button className="btn" type="submit">Email me a sign-in link</button>
            {sp.error && <p style={{ color: "var(--emergency)" }}>{sp.error}</p>}
          </form>
        )}
      </div>
    </main>
  );
}
