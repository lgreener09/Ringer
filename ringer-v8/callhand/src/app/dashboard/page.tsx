import { CallReview } from "./call-review";
import { smsConfigured } from "@/lib/notify";
import Link from "next/link";
import { getCtx, getOverview, emergencyDeliveryChecks } from "@/lib/dashboard/data";
import { getTradePack } from "@/lib/trade-packs";
import { Empty, Icon, JobItem, PageHead, ThreadItem } from "./ui";

export default async function Overview() {
  const ctx = await getCtx();
  const [o, checks] = await Promise.all([
    getOverview(ctx).catch(() => null),
    emergencyDeliveryChecks(ctx).catch(() => null),
  ]);
  const deliveryAlerts = (
    <>
      {!ctx.preview && !ctx.company.is_demo && !smsConfigured() && (
        <div className="alert-box err" role="status">
          Texting is off. Check open jobs here and call the crew directly for urgent work.
        </div>
      )}

      {checks === null && <div className="alert-box err" role="alert">SMS tracking unavailable. Verify open emergencies directly with the crew.</div>}
      {checks?.map(id => (
        <div key={id} className="alert-box err row" role="alert">
          <strong>Emergency SMS delivery unconfirmed. Contact the crew directly.</strong>
          <Link href={`/dashboard/jobs/${id}`}>Review job {id.slice(0, 8)}</Link>
        </div>
      ))}
    </>
  );
  if (!o) {
    return (
      <div className="stack-lg">
        <PageHead title="Overview" sub="Some records are unavailable." />
        {deliveryAlerts}
        <section className="card stack" role="alert">
          <h2>Job counts unavailable</h2>
          <p>Check open jobs and confirm urgent work directly with your crew before booking.</p>
          <Link className="btn" style={{ minHeight: 44 }} href="/dashboard/jobs?tab=open">Review open jobs</Link>
          <a className="btn secondary" style={{ minHeight: 44 }} href="/dashboard">Reload overview</a>
        </section>
        {!ctx.preview && <CallReview compact company={ctx.company.id} timezone={ctx.company.timezone}/>}
      </div>
    );
  }
  const pack = getTradePack(ctx.company.trade_pack);
  const tz = ctx.company.timezone;
  const setupLeft = o.setup.filter((s) => !s.done).length;
  const percent = o.usage?.percent ?? 0;
  const meterColor = percent >= 100 ? "var(--emergency)" : percent >= 80 ? "var(--urgent)" : "var(--brand)";

  return (
    <div className="stack-lg">
      <PageHead title="Overview" sub="Your calls, bookings, and priorities at a glance." />
      {deliveryAlerts}
      {o.openEmergencies > 0 && (
        <div className="alert-box err row" role="status" style={{ justifyContent: "space-between" }}>
          <strong>{o.openEmergencies} open {o.openEmergencies === 1 ? "emergency" : "emergencies"}</strong>
          <Link href="/dashboard/jobs?tab=open">Review open jobs</Link>
        </div>
      )}
      {!ctx.preview && <CallReview compact company={ctx.company.id} timezone={tz}/>}
      {o.callsToday === null && <div role="alert" className="alert-box err">
        Call counts unavailable. <Link href="/dashboard/calls">Check recent calls</Link>
      </div>}
      {o.jobsBookedToday === null && <div role="alert" className="alert-box err stack">
        Job history unavailable. New job and weekly job totals are incomplete.
        <a className="btn secondary" style={{ minHeight: 44, whiteSpace: "normal" }} href="/dashboard">Reload overview</a>
      </div>}
      <div className="stats">
        <div className="stat">
          <div className="stat-label">Calls answered today</div>
          <div className="stat-value">{o.callsToday ?? "—"}</div>
        </div>
        <div className="stat">
          <div className="stat-label">New jobs today</div>
          <div className="stat-value">{o.jobsBookedToday ?? "—"}</div>
        </div>
        <Link href="/dashboard/jobs?tab=open" className="stat emergency-link">
          <div className="stat-label">Open emergencies</div>
          <div className={`stat-value${o.openEmergencies ? " alert" : ""}`}>{o.openEmergencies}</div>
        </Link>
        <div className="stat">
          <div className="stat-label">Minutes this month</div>
          {o.usage ? <>
          <div className="stat-value">
            {o.usage.used}
            <span className="muted" style={{ fontSize: "1rem", fontWeight: 500 }}> / {o.usage.included}</span>
          </div>
          <div className="meter" style={{ marginTop: 6 }} aria-hidden="true">
            <div style={{ width: `${Math.min(100, percent)}%`, background: meterColor }} />
          </div>
          </> : <p role="status">Usage unavailable. <a href="/dashboard">Reload overview</a></p>}
        </div>
      </div>

      <div className="grid-3">
        <div className="stack-lg">
          <section>
            <div className="card-head">
              <h2>Needs your attention</h2>
              <Link href="/dashboard/jobs?tab=open">View jobs</Link>
            </div>
            {o.emailsNeedingReply === null && <div role="alert" className="alert-box err">
              Email replies unavailable. <Link href="/dashboard/inbox">Check inbox</Link>
            </div>}
            {o.needsCallback.length === 0 && o.emailsNeedingReply?.length === 0 ? (
              <div className="list"><Empty title="No pending replies">No new callbacks or emails need a reply.</Empty></div>
            ) : (
              <div className="list">
                {o.needsCallback.map((j) => <JobItem key={j.id} job={j} tz={tz} pack={pack} />)}
                {o.emailsNeedingReply?.map((t) => <ThreadItem key={t.id} t={t} />)}
              </div>
            )}
          </section>

          <section>
            <div className="card-head">
              <h2>Today&apos;s schedule</h2>
              {o.todaysJobs !== null && <Link href="/dashboard/jobs?tab=today">See all ({o.todaysJobs.length})</Link>}
            </div>
            <div className="list">
              {o.todaysJobs === null ? (
                <div className="alert-box err stack" role="alert">
                  Schedule unavailable. Check today’s jobs before booking.
                  <Link className="btn secondary" style={{ minHeight: 44, whiteSpace: "normal" }} href="/dashboard/jobs?tab=today">Check today’s jobs</Link>
                </div>
              ) : o.todaysJobs.length ? (
                o.todaysJobs.map((j) => <JobItem key={j.id} job={j} tz={tz} pack={pack} />)
              ) : (
                <Empty title="Nothing booked today">New bookings show up here as calls and emails come in.</Empty>
              )}
            </div>
          </section>
        </div>

        <div className="stack-lg">
          <section className="card stack">
            <h2>Last 7 days</h2>
            <dl className="dl" style={{ gridTemplateColumns: "1fr auto" }}>
              <dt>Calls answered</dt><dd><strong>{o.week.calls ?? "—"}</strong></dd>
              <dt>After-hours calls</dt><dd><strong>{o.week.afterHours ?? "—"}</strong></dd>
              <dt>Jobs booked</dt><dd><strong>{o.week.booked ?? "—"}</strong></dd>
              <dt>Emergency requests</dt><dd><strong>{o.week.emergencies ?? "—"}</strong></dd>
            </dl>
          </section>

          {setupLeft > 0 && (
            <section className="card">
              <div className="card-head">
                <h2>Finish setting up</h2>
                <span className="muted">{o.setup.length - setupLeft} of {o.setup.length}</span>
              </div>
              <p className="muted">A call report shows that Ringer received a call. Check forwarding separately from another phone before relying on it.</p>
              <ul className="checklist">
                {o.setup.map((s) => (
                  <li key={s.label}>
                    <Link href={s.href}>
                      <span className={`check${s.done ? " done" : ""}`}>{s.done && <Icon name="check" size={14} />}</span>
                      <span className={s.done ? "done-text" : undefined}>{s.label}</span>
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
