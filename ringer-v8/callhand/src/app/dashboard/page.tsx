import Link from "next/link";
import { getCtx, getOverview } from "@/lib/dashboard/data";
import { getTradePack } from "@/lib/trade-packs";
import { Empty, Icon, JobItem, PageHead, ThreadItem } from "./ui";

export default async function Overview() {
  const ctx = await getCtx();
  const o = await getOverview(ctx);
  const pack = getTradePack(ctx.company.trade_pack);
  const tz = ctx.company.timezone;
  const setupLeft = o.setup.filter((s) => !s.done).length;
  const nextStep = o.setup.find(s => !s.done);
  const meterColor = o.usage.percent >= 100 ? "var(--emergency)" : o.usage.percent >= 80 ? "var(--urgent)" : "var(--brand)";

  return (
    <div className="stack-lg">
      <PageHead title="Overview" sub="Your calls, bookings, and priorities at a glance." />

      <div className="stats">
        <Link className="stat" href="/dashboard/calls">
          <div className="stat-label">Calls answered today</div>
          <div className="stat-value">{o.callsToday}</div>
        </Link>
        <Link className="stat" href="/dashboard/jobs?tab=open" title="View open jobs">
          <div className="stat-label">New jobs today</div>
          <div className="stat-value">{o.jobsBookedToday}</div>
        </Link>
        <Link className="stat" href="#attention">
          <div className="stat-label">Open emergencies</div>
          <div className={`stat-value${o.openEmergencies ? " alert" : ""}`}>{o.openEmergencies}</div>
        </Link>
        <Link className="stat" href="/dashboard/billing">
          <div className="stat-label">Minutes this month</div>
          <div className="stat-value">
            {o.usage.used}
            <span className="muted" style={{ fontSize: "1rem", fontWeight: 500 }}> / {o.usage.included}</span>
          </div>
          <div className="meter" style={{ marginTop: 6 }} aria-hidden="true">
            <div style={{ width: `${Math.min(100, o.usage.percent)}%`, background: meterColor }} />
          </div>
        </Link>
      </div>

      <div className="grid-3">
        <div className="stack-lg">
          {nextStep && !o.needsCallback.length && !o.emailsNeedingReply.length && (
            <Link className="setup-next" href={nextStep.href}>
              <span><small>Shop setup · {o.setup.length - setupLeft} of {o.setup.length} complete</small>
                <strong>{nextStep.label}</strong></span>
              <span aria-hidden="true">→</span>
            </Link>
          )}
          <section id="attention">
            <div className="card-head">
              <h2>Needs your attention</h2>
              <Link href="/dashboard/jobs?tab=open">View jobs</Link>
            </div>
            {o.needsCallback.length + o.emailsNeedingReply.length === 0 ? (
              <div className="list"><Empty title="All caught up">No open emergencies, callbacks or email replies.</Empty></div>
            ) : (
              <div className="list">
                {o.needsCallback.map((j) => <JobItem key={j.id} job={j} tz={tz} pack={pack} />)}
                {o.emailsNeedingReply.map((t) => <ThreadItem key={t.id} t={t} />)}
              </div>
            )}
          </section>

          <section>
            <div className="card-head">
              <h2>Today&apos;s schedule</h2>
              <Link href="/dashboard/jobs?tab=today">See all</Link>
            </div>
            <div className="list">
              {o.todaysJobs.length ? (
                o.todaysJobs.map((j) => <JobItem key={j.id} job={j} tz={tz} pack={pack} />)
              ) : (
                <Empty title="No more visits today">Scheduled visits appear here until completed or cancelled.</Empty>
              )}
            </div>
          </section>

          {o.upcomingJobs.length > 0 && (
            <section>
              <div className="card-head">
                <h2>Next visits after today</h2>
                <Link href="/dashboard/jobs?tab=upcoming">All upcoming jobs</Link>
              </div>
              <div className="list">
                {o.upcomingJobs.map(j => <JobItem key={j.id} job={j} tz={tz} pack={pack} />)}
              </div>
            </section>
          )}
        </div>

        <div className="stack-lg">
          <section className="card stack">
            <h2>Last 7 days</h2>
            <dl className="dl" style={{ gridTemplateColumns: "1fr auto" }}>
              <dt>Calls answered</dt><dd><strong>{o.week.calls}</strong></dd>
              <dt>After-hours calls</dt><dd><strong>{o.week.afterHours}</strong></dd>
              <dt>Jobs booked</dt><dd><strong>{o.week.booked}</strong></dd>
              <dt>Emergency jobs</dt><dd><strong>{o.week.emergencies}</strong></dd>
            </dl>
          </section>

          {setupLeft > 0 && (
            <section className="card">
              <div className="card-head">
                <h2>Finish setting up</h2>
                <span className="muted">{o.setup.length - setupLeft} of {o.setup.length}</span>
              </div>
              <div className="meter" style={{ marginBottom: 12 }} aria-hidden="true">
                <div style={{ width: `${100 * (o.setup.length - setupLeft) / o.setup.length}%`, background: "var(--brand)" }} />
              </div>
              <ul className="checklist">
                {o.setup.map((s) => (
                  <li key={s.label}>
                    <Link href={s.href}>
                      <span className={`check${s.done ? " done" : ""}`}>{s.done && <Icon name="check" size={14} />}</span>
                      <span className={s.done ? "done-text" : undefined}>{s.done && <span className="setup-sr">Complete. </span>}{s.label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="card stack">
            <h2>Quick actions</h2>
            <Link href="/dashboard/jobs/new" className="btn"><Icon name="plus" size={16} /> Add a job</Link>
            <Link href="/dashboard/calls" className="btn secondary">Listen to recent calls</Link>
            <Link href="/dashboard/crew" className="btn secondary">Manage your crew</Link>
          </section>
        </div>
      </div>
    </div>
  );
}
