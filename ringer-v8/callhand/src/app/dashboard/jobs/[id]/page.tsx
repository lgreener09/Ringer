import Link from "next/link";
import { notFound } from "next/navigation";
import { formatInTimeZone } from "date-fns-tz";
import { getCtx, getJob, listWorkers } from "@/lib/dashboard/data";
import { getTradePack, getJobType } from "@/lib/trade-packs";
import { mapsLink } from "@/lib/notify";
import { assignWorker, rescheduleJob, setJobStatus } from "../../actions";
import { Icon, Notice, StatusBadge, UrgencyBadge, fmtDuration, fmtPhone, fmtWhen, ago, sourceLabel } from "../../ui";

const TEXT_LABEL: Record<string, string> = {
  confirmation: "Booking confirmation",
  reminder: "Reminder",
  on_the_way: "On the way",
  review_request: "Review request",
  emergency_ack: "Emergency received",
  missed_call: "Missed-call text-back",
};

export default async function JobDetail({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string; error?: string; demo?: string }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const ctx = await getCtx();
  const found = await getJob(ctx, id);
  if (!found) notFound();
  const { job, calls, threads, texts } = found;
  const workers = (await listWorkers(ctx)).filter((w) => w.active || w.id === job.worker?.id);
  const tz = ctx.company.timezone;
  const jobType = getJobType(getTradePack(ctx.company.trade_pack), job.job_type);
  const closed = job.status === "done" || job.status === "cancelled";

  return (
    <div className="stack-lg">
      <div>
        <Link href="/dashboard/jobs" className="row small" style={{ textDecoration: "none", gap: 4 }}>
          <Icon name="back" size={16} /> All jobs
        </Link>
        <div className="spread" style={{ marginTop: 10 }}>
          <div className="row">
            <h1>{jobType.label}</h1>
            <UrgencyBadge u={job.urgency} />
            <StatusBadge s={job.status} />
          </div>
          {!closed && (
            <form action={setJobStatus} className="row">
              <input type="hidden" name="id" value={job.id} />
              {job.status !== "dispatched" && <button className="btn" name="status" value="dispatched">Mark on the way</button>}
              <button className="btn secondary" name="status" value="done">Mark done</button>
              <button className="btn danger" name="status" value="cancelled">Cancel job</button>
            </form>
          )}
          {closed && (
            <form action={setJobStatus}>
              <input type="hidden" name="id" value={job.id} />
              <button className="btn secondary" name="status" value={job.scheduled_start ? "scheduled" : "new"}>Reopen job</button>
            </form>
          )}
        </div>
      </div>

      <Notice sp={sp} />

      <div className="grid-3">
        <div className="stack-lg">
          <section className="card stack">
            <h2>What&apos;s going on</h2>
            <p style={{ margin: 0 }}>{job.summary}</p>
            {job.interim_advice_given && (
              <div className="alert-box info small">
                <strong>Customer was told:</strong> {job.interim_advice_given}
              </div>
            )}
            <dl className="dl">
              <dt>When</dt>
              <dd>{job.scheduled_start ? fmtWhen(job.scheduled_start, tz) : <strong style={{ color: "var(--urgent)" }}>ASAP: call the customer</strong>}</dd>
              <dt>Customer</dt>
              <dd>
                {job.customer ? (
                  <Link href={`/dashboard/customers/${job.customer.id}`}>{job.customer.name ?? "Unnamed"}</Link>
                ) : "Unknown"}
              </dd>
              {job.customer?.phone && (
                <>
                  <dt>Phone</dt>
                  <dd><a href={`tel:${job.customer.phone}`}>{fmtPhone(job.customer.phone)}</a></dd>
                </>
              )}
              {job.customer?.email && (
                <>
                  <dt>Email</dt>
                  <dd><a href={`mailto:${job.customer.email}`}>{job.customer.email}</a></dd>
                </>
              )}
              <dt>Address</dt>
              <dd>
                {job.address ? (
                  <>
                    {job.address} · <a href={mapsLink(job.address)} target="_blank" rel="noreferrer">Open in Maps</a>
                  </>
                ) : "Not given"}
              </dd>
              <dt>Came in by</dt>
              <dd>{sourceLabel(job.source)}, {ago(job.created_at)}</dd>
            </dl>
          </section>

          {calls.map((c) => (
            <section key={c.id} className="card stack">
              <div className="spread">
                <h2>Phone call</h2>
                <span className="muted">{fmtWhen(c.created_at, tz)} · {fmtDuration(c.duration_seconds)}</span>
              </div>
              {c.summary && <p style={{ margin: 0 }}>{c.summary}</p>}
              {c.recording_url && <audio controls src={c.recording_url} style={{ width: "100%" }} />}
              {c.transcript && (
                <details>
                  <summary style={{ cursor: "pointer", fontWeight: 600 }}>Read the transcript</summary>
                  <pre className="transcript" style={{ marginTop: 10 }}>{c.transcript}</pre>
                </details>
              )}
            </section>
          ))}

          {threads.map((t) => (
            <section key={t.id} className="card stack">
              <div className="spread">
                <h2>Email: {t.subject}</h2>
                <Link href={`/dashboard/inbox/${t.id}`} className="small">Open in inbox</Link>
              </div>
              <div className="timeline">
                {t.messages.map((m, i) => (
                  <div key={i} className={`msg${m.direction === "outbound" ? " out" : ""}`}>
                    <div className="msg-head">
                      {m.direction === "inbound" ? "Customer" : "Sent by Ringer"} · {fmtWhen(m.created_at, tz)}
                    </div>
                    <pre>{m.body}</pre>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        <div className="stack-lg">
          <section className="card stack">
            <h2>Texts to customer</h2>
            {texts.length ? (
              <div className="timeline">
                {texts.map((t, i) => (
                  <div key={i} className="msg out">
                    <div className="msg-head">{TEXT_LABEL[t.kind] ?? t.kind} · {fmtWhen(t.created_at, tz)}</div>
                    <div className="small">{t.body}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted" style={{ margin: 0 }}>None yet. Confirmations, on-the-way and review texts show up here.</p>
            )}
          </section>

          <section className="card stack">
            <h2>Crew</h2>
            <form action={assignWorker} className="stack">
              <input type="hidden" name="id" value={job.id} />
              <div>
                <label htmlFor="worker">Assigned to</label>
                <select id="worker" name="worker_id" defaultValue={job.worker?.id ?? ""}>
                  <option value="">Unassigned</option>
                  {workers.map((w) => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </div>
              <label className="row" style={{ fontWeight: 500 }}>
                <input type="checkbox" name="notify" defaultChecked /> Text them the job details
              </label>
              <button className="btn secondary" type="submit">Save</button>
            </form>
            {workers.length === 0 && <p className="muted" style={{ margin: 0 }}>No crew yet. <Link href="/dashboard/crew">Add your crew</Link>.</p>}
          </section>

          <section className="card stack">
            <h2>{job.scheduled_start ? "Reschedule" : "Book a time"}</h2>
            <form action={rescheduleJob} className="stack">
              <input type="hidden" name="id" value={job.id} />
              <div className="field-grid">
                <div>
                  <label htmlFor="date">Date</label>
                  <input id="date" name="date" type="date" required defaultValue={job.scheduled_start ? formatInTimeZone(new Date(job.scheduled_start), tz, "yyyy-MM-dd") : ""} />
                </div>
                <div>
                  <label htmlFor="time">Time</label>
                  <input id="time" name="time" type="time" required step={900} defaultValue={job.scheduled_start ? formatInTimeZone(new Date(job.scheduled_start), tz, "HH:mm") : ""} />
                </div>
              </div>
              <p className="hint" style={{ margin: 0 }}>Takes about {jobType.duration_minutes} minutes. We&apos;ll check it doesn&apos;t overlap another job.</p>
              <button className="btn secondary" type="submit">Save time</button>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
