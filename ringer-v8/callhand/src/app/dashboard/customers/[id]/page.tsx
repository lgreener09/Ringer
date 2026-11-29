import Link from "next/link";
import { notFound } from "next/navigation";
import { getCtx, getCustomer } from "@/lib/dashboard/data";
import { getTradePack } from "@/lib/trade-packs";
import { CallItem, Empty, Icon, JobItem, ThreadItem, fmtPhone, ago } from "../../ui";

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getCtx();
  const found = await getCustomer(ctx, id);
  if (!found) notFound();
  const { customer: c, jobs, calls, threads } = found;
  const pack = getTradePack(ctx.company.trade_pack);

  return (
    <div className="stack-lg">
      <div>
        <Link href="/dashboard/customers" className="row small" style={{ textDecoration: "none", gap: 4 }}>
          <Icon name="back" size={16} /> Customers
        </Link>
        <div className="spread" style={{ marginTop: 10 }}>
          <div>
            <h1>{c.name ?? "Unnamed customer"}</h1>
            <p className="muted" style={{ margin: "4px 0 0" }}>Customer since {ago(c.created_at).replace(" ago", "")}</p>
          </div>
          <div className="row">
            {c.phone && <a className="btn" href={`tel:${c.phone}`}><Icon name="phone" size={16} /> Call {fmtPhone(c.phone)}</a>}
            {c.email && <a className="btn secondary" href={`mailto:${c.email}`}><Icon name="mail" size={16} /> Email</a>}
          </div>
        </div>
      </div>

      <section>
        <div className="card-head">
          <h2>Jobs</h2>
          <Link href="/dashboard/jobs/new">New job</Link>
        </div>
        <div className="list">
          {jobs.length ? jobs.map((j) => <JobItem key={j.id} job={j} tz={ctx.company.timezone} pack={pack} />) : <Empty title="No jobs yet" />}
        </div>
      </section>

      <div className="grid-2">
        <section>
          <div className="card-head"><h2>Calls</h2></div>
          <div className="list">
            {calls.length ? calls.map((k) => <CallItem key={k.id} call={k} />) : <Empty title="No calls" />}
          </div>
        </section>
        <section>
          <div className="card-head"><h2>Emails</h2></div>
          <div className="list">
            {threads.length ? threads.map((t) => <ThreadItem key={t.id} t={t} />) : <Empty title="No emails" />}
          </div>
        </section>
      </div>
    </div>
  );
}
