import { randomUUID } from "node:crypto";
import Link from "next/link";
import { getCtx, listWorkers } from "@/lib/dashboard/data";
import { getTradePack } from "@/lib/trade-packs";
import { createManualJob } from "../../actions";
import { Icon, Notice, PageHead } from "../../ui";

export default async function NewJob({ searchParams }: { searchParams: Promise<{ error?: string; demo?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const pack = getTradePack(ctx.company.trade_pack);
  const workers = (await listWorkers(ctx)).filter((w) => w.active);

  return (
    <div className="stack-lg" style={{ maxWidth: 760 }}>
      <div>
        <Link href="/dashboard/jobs" className="row small" style={{ textDecoration: "none", gap: 4 }}>
          <Icon name="back" size={16} /> All jobs
        </Link>
        <div style={{ marginTop: 10 }}>
          <PageHead title="New job" sub="For calls you took yourself, walk-ins or repeat customers." />
        </div>
      </div>
      <Notice sp={sp} />

      <form action={createManualJob} className="card stack-lg">
        <input type="hidden" name="request_id" value={randomUUID()} />
        <section className="stack">
          <h2>Customer</h2>
          <div className="field-grid">
            <div>
              <label htmlFor="cn">Name</label>
              <input id="cn" name="customer_name" autoComplete="off" />
            </div>
            <div>
              <label htmlFor="cp">Phone</label>
              <input id="cp" name="customer_phone" type="tel" autoComplete="off" placeholder="416 555 1234" />
            </div>
            <div>
              <label htmlFor="ce">Email (optional)</label>
              <input id="ce" name="customer_email" type="email" autoComplete="off" />
            </div>
            <div>
              <label htmlFor="ad">Service address</label>
              <input id="ad" name="address" autoComplete="off" />
            </div>
          </div>
          <p className="hint" style={{ margin: 0 }}>We&apos;ll match an existing customer by phone or email.</p>
        </section>

        <section className="stack">
          <h2>The job</h2>
          <div className="field-grid">
            <div>
              <label htmlFor="jt">Type of job</label>
              <select id="jt" name="job_type" defaultValue={pack.job_types[0]?.id}>
                {pack.job_types.map((j) => (
                  <option key={j.id} value={j.id}>{j.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="ur">Urgency</label>
              <select id="ur" name="urgency" defaultValue="routine">
                <option value="emergency">Emergency (texts on-call now)</option>
                <option value="urgent">Urgent</option>
                <option value="routine">Routine</option>
              </select>
            </div>
            <div className="full">
              <label htmlFor="su">What&apos;s going on</label>
              <textarea id="su" name="summary" required placeholder="e.g. Kitchen sink draining slowly, already tried a plunger." />
            </div>
          </div>
        </section>

        <section className="stack">
          <h2>When and who</h2>
          <div className="field-grid">
            <div>
              <label htmlFor="dt">Date (leave empty for ASAP)</label>
              <input id="dt" name="date" type="date" />
            </div>
            <div>
              <label htmlFor="tm">Time</label>
              <input id="tm" name="time" type="time" step={900} />
            </div>
            <div className="full">
              <label htmlFor="wk">Assign to</label>
              <select id="wk" name="worker_id" defaultValue="">
                <option value="">First available crew member</option>
                {workers.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
              <p className="hint">{ctx.company.is_demo ? "Demo jobs don’t send texts." : "Job texts depend on your plan and notification settings."}</p>
            </div>
          </div>
        </section>

        <div className="row">
          <button className="btn" type="submit">Create job</button>
          <Link href="/dashboard/jobs" className="btn secondary">Cancel</Link>
        </div>
      </form>
    </div>
  );
}
