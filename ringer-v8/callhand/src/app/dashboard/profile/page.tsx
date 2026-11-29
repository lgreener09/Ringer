import { getCtx } from "@/lib/dashboard/data";
import { PROFILE_LIMITS } from "@/lib/profile";
import { saveProfile } from "../actions";
import { Notice, PageHead } from "../ui";

const FIELDS: { name: string; label: string; hint: string; placeholder: string }[] = [
  {
    name: "services_offered",
    label: "Services you offer",
    hint: "So it can tell callers \"yes, we do that.\"",
    placeholder: "Leaks and burst pipes, drain cleaning, water heaters (tank and tankless), sump pumps, toilet and faucet installs, bathroom rough-ins",
  },
  {
    name: "services_not_offered",
    label: "Services you don't offer",
    hint: "It politely tells callers you don't do these, instead of booking a job you'll turn down.",
    placeholder: "No septic systems, no commercial buildings, no gas line work",
  },
  {
    name: "pricing_policy",
    label: "Pricing policy",
    hint: "The only price it will ever mention. Leave empty and it says the office will confirm pricing.",
    placeholder: "$120 service call fee, credited toward the repair. We don't give quotes over the phone.",
  },
  { name: "payment_methods", label: "Payment methods", hint: "", placeholder: "Debit, credit card, e-transfer" },
  { name: "warranty", label: "Warranty", hint: "", placeholder: "1 year on labour, manufacturer warranty on parts" },
  {
    name: "emergency_notes",
    label: "Your extra emergencies",
    hint: "On top of the standard ones (flooding, sewage, no water). These go straight to your on-call phone.",
    placeholder: "No hot water for a home with a newborn or elderly resident. Any leak in a condo unit above another unit.",
  },
];

export default async function Profile({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string; demo?: string }> }) {
  const sp = await searchParams;
  const { company: c, preview } = await getCtx();
  const faq = c.faq ?? [];
  const values = c as unknown as Record<string, string | null>;

  return (
    <div className="stack-lg" style={{ maxWidth: 860 }}>
      <PageHead
        title="Shop profile"
        sub={"What your receptionist knows about your business. It only says what's written here. Anything not covered gets \u201cthe office will confirm.\u201d"}
      />
      <Notice sp={sp} />

      <form action={saveProfile} className="card stack-lg">
        <section className="stack">
          <h2>Your business</h2>
          {FIELDS.map((f) => (
            <div key={f.name}>
              <label htmlFor={f.name}>{f.label}</label>
              <textarea
                id={f.name}
                name={f.name}
                maxLength={PROFILE_LIMITS.text}
                defaultValue={values[f.name] ?? ""}
                placeholder={f.placeholder}
                style={{ minHeight: 80 }}
              />
              {f.hint && <p className="hint">{f.hint}</p>}
            </div>
          ))}
        </section>

        <section className="stack">
          <div>
            <h2>Common questions</h2>
            <p className="muted" style={{ margin: "4px 0 0" }}>Questions customers ask you a lot, with your answer. Up to {PROFILE_LIMITS.faqItems}.</p>
          </div>
          {Array.from({ length: PROFILE_LIMITS.faqItems }).map((_, i) => (
            <div key={i} className="field-grid">
              <div>
                <label htmlFor={`faq_q_${i}`}>Question {i + 1}</label>
                <input
                  id={`faq_q_${i}`}
                  name={`faq_q_${i}`}
                  maxLength={PROFILE_LIMITS.faqQ}
                  defaultValue={faq[i]?.q ?? ""}
                  placeholder={i === 0 ? "Do you work weekends?" : ""}
                />
              </div>
              <div>
                <label htmlFor={`faq_a_${i}`}>Your answer</label>
                <input
                  id={`faq_a_${i}`}
                  name={`faq_a_${i}`}
                  maxLength={PROFILE_LIMITS.faqA}
                  defaultValue={faq[i]?.a ?? ""}
                  placeholder={i === 0 ? "Saturdays 9 to 1. Emergencies any time." : ""}
                />
              </div>
            </div>
          ))}
        </section>

        <div>
          <button className="btn" type="submit">{preview ? "Save (demo)" : "Save profile"}</button>
        </div>
      </form>
    </div>
  );
}
