import { randomUUID } from "node:crypto";
import { phoneKey } from "@/lib/voice/identity";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { listTradePacks } from "@/lib/trade-packs";
import { TERMS_VERSION } from "@/lib/terms";

const setupErrors = {
  request: "Reload the setup form",
  phone: "Enter a valid 10-digit mobile number",
  business: "Check the business name and trade",
  required: "Name and phone are required",
  terms: "Please accept the terms of service to continue",
};

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

async function createCompany(formData: FormData) {
  "use server";
  // A repeated field can give the owner and the server different values.
  for (const key of ["name", "trade", "phone", "request", "terms"]) {
    const values = formData.getAll(key);
    if (values.length > 1 || values.some(value => typeof value !== "string")) {
      redirect("/onboarding?error=" + setupErrors.request);
    }
  }
  const name = String(formData.get("name") ?? "").trim();
  const trade = String(formData.get("trade") ?? "plumbing");
  const phone = phoneKey(String(formData.get("phone") ?? "").trim());
  const token = String(formData.get("request") ?? "");
  if (!/^[a-f0-9]{32}$/.test(token)) redirect("/onboarding?error=" + setupErrors.request);
  if (!/^\+1[2-9]\d{2}[2-9]\d{6}$/.test(phone)) redirect("/onboarding?error=" + setupErrors.phone);
  if (name.length > 100 || !listTradePacks().some(p => p.id === trade)) redirect("/onboarding?error=" + setupErrors.business);
  if (!name || !phone) redirect("/onboarding?error=" + setupErrors.required);
  if (formData.get("terms") !== "on") redirect("/onboarding?error=" + setupErrors.terms);

  const supabase = await supabaseServer().catch(() => null);
  if (!supabase) redirect("/onboarding?error=shop-unavailable");
  const base = slugify(name) || "shop";
  // Add a short suffix so two "ABC Plumbing" shops don't collide.
  const slug = `${base}-${token.slice(0, 16)}`;
  let confirmed = false;
  try {
    const { data, error } = await supabase.rpc("create_company", {
      p_name: name,
      p_slug: slug,
      p_trade_pack: trade,
      p_owner_phone: phone,
      p_terms_version: TERMS_VERSION,
    });
    confirmed = !error && typeof data === "string" && !!data.trim();
  } catch {
    // A lost response may follow a successful commit. Never repeat the write here.
  }
  if (!confirmed) {
    try {
      const result = await supabase.from("companies").select("id, slug, name, trade_pack, owner_phone, terms_version").eq("slug", slug).maybeSingle();
      confirmed = !result.error && typeof result.data?.id === "string" && !!result.data.id.trim() &&
        result.data.slug === slug && result.data.name === name && result.data.trade_pack === trade &&
        result.data.owner_phone === phone && result.data.terms_version === TERMS_VERSION;
    } catch {
      // Recovery below checks membership before offering another setup form.
    }
  }
  if (!confirmed) redirect("/onboarding?error=setup-unconfirmed");
  redirect("/dashboard/settings?welcome=1");
}

export default async function Onboarding({ searchParams }: { searchParams: Promise<{ error?: string | string[] }> }) {
  const params = await searchParams;
  // Repeated query parameters must never hide a pending recovery screen.
  const errors = Array.isArray(params.error) ? params.error : [params.error];
  const sp = { error: errors.find(value => value === "setup-unconfirmed" || value === "shop-unavailable") ?? errors[0] };
  if (sp.error === "shop-unavailable" || sp.error === "setup-unconfirmed") {
    return (
      <main className="wrap" style={{ maxWidth: 520 }}>
        <section className="card stack" role="alert">
          <h1>{sp.error === "shop-unavailable" ? "We couldn’t load your shop" : "We couldn’t confirm setup"}</h1>
          <p>Check your dashboard before starting setup again. If your shop is already saved, it will open there.</p>
          <a className="btn" href="/dashboard" style={{ minHeight: 44, whiteSpace: "normal" }}>Check dashboard</a>
        </section>
      </main>
    );
  }
  const fieldStyle = { minHeight: 44, fontSize: 16, maxWidth: "100%" } as const;
  const packs = listTradePacks();
  const knownErrors = Object.values(setupErrors);
  const message = sp.error && (knownErrors.includes(sp.error) ? sp.error : "Check your setup details and try again.");
  return (
    <main className="wrap" style={{ maxWidth: 520, paddingTop: 60 }}>
      <form action={createCompany} className="card stack">
        <input type="hidden" name="request" value={randomUUID().replaceAll("-", "")}/>
        <h1>Set up your shop</h1>
        {message && <p role="alert" style={{ color: "var(--emergency)", overflowWrap: "anywhere" }}>{message}</p>}
        <div>
          <label htmlFor="name">Business name</label>
          <input style={fieldStyle} id="name" name="name" autoComplete="organization" maxLength={100} required placeholder="e.g. Peel Region Plumbing" />
        </div>
        <div>
          <label htmlFor="trade">Trade</label>
          <select style={fieldStyle} id="trade" name="trade" defaultValue="plumbing">
            {packs.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="phone">Your Canadian mobile</label>
          <input style={fieldStyle} id="phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" required placeholder="416 555 0123" />
        </div>
        <label style={{ display: "flex", minHeight: 44, gap: 10, alignItems: "flex-start", fontWeight: 500 }}>
          <input type="checkbox" name="terms" required style={{ marginTop: 3 }} />
          <span>
            I agree to the <a href="/terms" target="_blank" rel="noreferrer">terms of service</a> and{" "}
            <a href="/privacy" target="_blank" rel="noreferrer">privacy policy</a>, including that callers are told they&apos;ve reached an AI receptionist and that calls are recorded.
          </span>
        </label>
        <button className="btn" type="submit" style={{ minHeight: 44, whiteSpace: "normal" }}>Create my front desk</button>
      </form>
    </main>
  );
}
