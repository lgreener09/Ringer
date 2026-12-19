import CreateButton from "./CreateButton";
import { shopPhone } from "@/lib/shop-phone";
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
  const phone = shopPhone(String(formData.get("phone") ?? ""));
  if (!name || name.length > 100) redirect("/onboarding?error=Enter a business name up to 100 characters");
  if (!phone) redirect("/onboarding?error=Enter a valid 10-digit mobile number including the area code");
  if (!listTradePacks().some(pack => pack.id === trade)) redirect("/onboarding?error=Choose a listed trade");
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
  if (error) redirect("/onboarding?error=Could not create your shop. Check your details and try again.");
  redirect("/dashboard/settings?welcome=1");
}

export default async function Onboarding({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const packs = listTradePacks();
  return (
    <main className="wrap" style={{ maxWidth: 540, paddingTop: "clamp(20px, 6vh, 64px)" }}>
      <form action={createCompany} className="card stack setup-form">
        <h1>Set up your shop</h1>
        <p className="muted">Enter the name callers should hear. Next, review your hours and shop details. Creating your shop leaves your phone line unchanged.</p>
        <div>
          <label htmlFor="name">Business name</label>
          <input id="name" name="name" autoComplete="organization" maxLength={100} required placeholder="e.g. Peel Region Plumbing" />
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
          <label htmlFor="phone">Owner mobile number</label>
          <input id="phone" name="phone" type="tel" autoComplete="tel" aria-describedby="mobile-note" required placeholder="416 555 0123" />
          <p id="mobile-note" className="hint">Include your area code. This is where job alerts go once texting is enabled.</p>
        </div>
        <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontWeight: 500 }}>
          <input type="checkbox" name="terms" required style={{ marginTop: 3 }} />
          <span>
            I agree to the <a href="/terms" target="_blank" rel="noreferrer">terms of service</a> and{" "}
            <a href="/privacy" target="_blank" rel="noreferrer">privacy policy</a>, including that callers are told they&apos;ve reached an AI receptionist and that calls are recorded.
          </span>
        </label>
        <CreateButton />
        {sp.error && <p role="alert" className="alert-box err">{sp.error}</p>}
      </form>
    </main>
  );
}
