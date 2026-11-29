/**
 * The shop profile: facts each owner fills in about their own business.
 * It's added to the phone and email prompts so every shop's receptionist
 * answers with that shop's services, fees and policies.
 */
export interface ShopProfile {
  services_offered?: string | null;
  services_not_offered?: string | null;
  pricing_policy?: string | null;
  payment_methods?: string | null;
  warranty?: string | null;
  emergency_notes?: string | null;
  faq?: { q: string; a: string }[] | null;
}

export const PROFILE_LIMITS = { text: 600, faqItems: 8, faqQ: 160, faqA: 500 };

export function profileToPrompt(p: ShopProfile): string {
  const lines: string[] = [];
  const add = (label: string, v?: string | null) => {
    if (v && v.trim()) lines.push(`- ${label}: ${v.trim()}`);
  };
  add("Services we offer", p.services_offered);
  add("Services we do NOT offer (say so politely and suggest they find another company)", p.services_not_offered);
  add("Pricing policy (you may repeat this exactly; never quote any other price)", p.pricing_policy);
  add("Payment methods", p.payment_methods);
  add("Warranty", p.warranty);
  add("Extra emergencies for this shop (treat these as emergency too)", p.emergency_notes);
  const faq = (p.faq ?? []).filter((f) => f.q?.trim() && f.a?.trim());
  if (faq.length) {
    lines.push("- Owner's answers to common questions:");
    for (const f of faq) lines.push(`  Q: ${f.q.trim()}\n  A: ${f.a.trim()}`);
  }
  if (!lines.length) return "SHOP PROFILE: (not filled in yet; for questions about prices, services or policies, say the office will confirm.)";
  return [
    "SHOP PROFILE (facts from the owner; only state facts listed here or in the trade pack; if a question isn't covered, say the office will confirm; never invent prices, services or policies):",
    ...lines,
  ].join("\n");
}
