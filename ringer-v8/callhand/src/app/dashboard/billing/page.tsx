import { format } from "date-fns";
import { getCtx, getUsage } from "@/lib/dashboard/data";
import { PLANS, PLAN_ORDER, getPlan } from "@/lib/plans";
import { PageHead } from "../ui";

const STATUS_LABEL: Record<string, string> = {
  pilot: "Free pilot",
  trialing: "Free trial",
  active: "Active",
  past_due: "Payment failed: update your card",
  canceled: "Cancelled",
  incomplete: "Waiting for payment",
  unpaid: "Unpaid",
  paused: "Paused",
};

export default async function Billing({ searchParams }: { searchParams: Promise<{ success?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  if (!ctx.preview && ctx.role !== "owner") return <p>Only the shop owner can manage billing.</p>;
  const { company } = ctx;
  const plan = getPlan(company.plan);
  const usage = await getUsage(ctx);
  const barColor = usage.percent >= 100 ? "var(--emergency)" : usage.percent >= 80 ? "var(--urgent)" : "var(--brand)";
  const hasStripe = !!company.stripe_customer_id;
  const subscribed = company.subscription_status === "active" || company.subscription_status === "past_due";

  return (
    <div className="stack-lg">
      <PageHead title="Plan & billing" sub="Your plan, minutes used this month, and invoices." />
      {sp.success && <div className="alert-box ok">Thanks! Your subscription is set up. It can take a minute to show here.</div>}

      <section className="card stack">
        <div className="spread">
          <div>
            <h2>{plan.name} plan</h2>
            <p className="muted" style={{ margin: "2px 0 0" }}>
              ${plan.priceCad}/month CAD · {STATUS_LABEL[company.subscription_status ?? ""] ?? company.subscription_status}
            </p>
          </div>
          {hasStripe && !ctx.preview && (
            <form action="/api/billing/portal" method="post">
              <button className="btn secondary" type="submit">Card and invoices</button>
            </form>
          )}
        </div>
        <div>
          <div className="spread">
            <strong>{usage.used} of {usage.included} minutes used</strong>
            <span className="muted">{format(usage.periodStart, "MMM d")} to {format(usage.periodEnd, "MMM d")}</span>
          </div>
          <div className="meter" style={{ marginTop: 8 }} role="progressbar" aria-label="Minutes used this period" aria-valuenow={usage.used} aria-valuemin={0} aria-valuemax={usage.included}>
            <div style={{ width: `${Math.min(100, usage.percent)}%`, background: barColor }} />
          </div>
          <p className="muted" style={{ margin: "8px 0 0" }}>
            {usage.overage > 0
              ? plan.overagePerMinuteCad !== null
                ? `${usage.overage} extra minutes × $${plan.overagePerMinuteCad.toFixed(2)} = $${(usage.overage * plan.overagePerMinuteCad).toFixed(2)} on your next bill.`
                : `You're ${usage.overage} minutes over. Calls are kept short until next month. Upgrade to Pro for full coverage.`
              : `We text you at 80% and 100% so there are no surprises.`}
          </p>
        </div>
      </section>

      <section>
        <h2 style={{ marginBottom: 12 }}>{subscribed ? "Change plan" : "Choose a plan"}</h2>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 14 }}>
          {PLAN_ORDER.map((id) => {
            const p = PLANS[id];
            const current = id === plan.id;
            return (
              <div key={id} className="card stack" style={current ? { borderColor: "var(--brand)", borderWidth: 2 } : undefined}>
                <div>
                  <div className="spread">
                    <strong>{p.name}</strong>
                    {current && <span className="badge brand">Current</span>}
                  </div>
                  <div style={{ fontFamily: "'Inter Tight', Inter, sans-serif", fontSize: 30, fontWeight: 700, letterSpacing: "-0.02em" }}>
                    ${p.priceCad}<span className="muted" style={{ fontSize: 14, fontWeight: 400 }}> /month</span>
                  </div>
                  <div className="muted">{p.blurb}</div>
                </div>
                <ul style={{ margin: 0, paddingLeft: 18, color: "var(--ink-2)" }}>
                  {p.bullets.map((b) => <li key={b}>{b}</li>)}
                </ul>
                {ctx.preview ? null : current && subscribed ? null : subscribed ? (
                  <form action="/api/billing/portal" method="post">
                    <button className="btn secondary" type="submit">Switch plan</button>
                  </form>
                ) : (
                  <form action="/api/billing/checkout" method="post">
                    <input type="hidden" name="plan" value={id} />
                    <button className="btn" type="submit">Choose {p.name}</button>
                  </form>
                )}
              </div>
            );
          })}
        </div>
        <p className="muted">Prices in Canadian dollars, plus tax. Month to month, cancel anytime.</p>
      </section>
    </div>
  );
}
