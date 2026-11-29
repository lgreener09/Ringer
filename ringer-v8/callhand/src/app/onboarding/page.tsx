import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { listTradePacks } from "@/lib/trade-packs";
import { TERMS_VERSION } from "@/lib/terms";

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

async function createCompany(formData: FormData) {
  "use server";
  const name = String(formData.get("name") ?? "").trim();
  const trade = String(formData.get("trade") ?? "plumbing");
  const phone = String(formData.get("phone") ?? "").trim();
  if (!name || !phone) redirect("/onboarding?error=Name and phone are required");
  if (formData.get("terms") !== "on") redirect("/onboarding?error=Please accept the terms of service to continue");

  const supabase = await supabaseServer();
  const base = slugify(name) || "shop";
  // Add a short suffix so two "ABC Plumbing" shops don't collide.
  const slug = `${base}-${Math.random().toString(36).slice(2, 6)}`;
  const { error } = await supabase.rpc("create_company", {
    p_name: name,
    p_slug: slug,
    p_trade_pack: trade,
    p_owner_phone: phone,
    p_terms_version: TERMS_VERSION,
  });
  if (error) redirect(`/onboarding?error=${encodeURIComponent(error.message)}`);
  redirect("/dashboard/settings?welcome=1");
}

export default async function Onboarding({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const packs = listTradePacks();
  return (
    <main className="wrap" style={{ maxWidth: 520, paddingTop: 60 }}>
      <form action={createCompany} className="card stack">
        <h1>Set up your shop</h1>
        <div>
          <label htmlFor="name">Business name</label>
          <input id="name" name="name" required placeholder="e.g. Peel Region Plumbing" />
        </div>
        <div>
          <label htmlFor="trade">Trade</label>
          <select id="trade" name="trade" defaultValue="plumbing">
            {packs.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="phone">Your mobile (for job texts)</label>
          <input id="phone" name="phone" required placeholder="+14165551234" />
        </div>
        <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontWeight: 500 }}>
          <input type="checkbox" name="terms" required style={{ marginTop: 3 }} />
          <span>
            I agree to the <a href="/terms" target="_blank" rel="noreferrer">terms of service</a> and{" "}
            <a href="/privacy" target="_blank" rel="noreferrer">privacy policy</a>, including that callers are told they&apos;ve reached an AI receptionist and that calls are recorded.
          </span>
        </label>
        <button className="btn" type="submit">Create my front desk</button>
        {sp.error && <p style={{ color: "var(--emergency)" }}>{sp.error}</p>}
      </form>
    </main>
  );
}
