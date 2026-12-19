import { VisitTime } from "./visit-time";
import { bookingCode, phoneKey } from "@/lib/voice/identity";
import { checkGoogleWindow } from "@/lib/google/busy";
import { CrewMessage } from "./crew-message";
import { StatusButton } from "./status-button";
import Link from "next/link";
import { notFound } from "next/navigation";
import { formatInTimeZone } from "date-fns-tz";
import { getCtx, getJob, listWorkers } from "@/lib/dashboard/data";
import { getTradePack, getJobType } from "@/lib/trade-packs";
import { mapsLink, jobCardText, smsConfigured } from "@/lib/notify";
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
  searchParams: Promise<{ checkCalendar?: string; saved?: string; sms?: string; dispatch?: string; error?: string; demo?: string }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const ctx = await getCtx();
  const found = await getJob(ctx, id);
  if (!found) notFound();
  const { job, calls, threads, texts } = found;
  const checkable = !ctx.preview && ["scheduled","dispatched"].includes(job.status) && job.scheduled_start && job.scheduled_end;
  const report = checkable && sp.checkCalendar === "1"
    ? await checkGoogleWindow(ctx.company.id, new Date(job.scheduled_start!), new Date(job.scheduled_end!), job.id)
        .catch(() => null)
    : undefined;
  const workers = (await listWorkers(ctx)).filter((w) => w.active || w.id === job.worker?.id);
  const tz = ctx.company.timezone;
  const reference = ctx.company.is_demo && !ctx.preview && job.source === "call" &&
    process.env.VAPI_SERVER_SECRET && job.customer?.phone && phoneKey(job.customer.phone)
    ? bookingCode(ctx.company.id, job.id, job.customer.phone) : null;
  const jobType = getJobType(getTradePack(ctx.company.trade_pack), job.job_type);
  const canText = !ctx.preview && !ctx.company.is_demo && smsConfigured();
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
          <div className="row">
            {(closed
              ? [[job.scheduled_start ? "scheduled" : "new", "Reopen job", "secondary"]]
              : [
                  ...(job.status === "dispatched" ? [] : [["dispatched", "Mark on the way", ""]]),
                  ["done", "Mark done", "secondary"],
                  ["cancelled", "Cancel job", "danger"],
                ]
            ).map(([status, label, tone]) => (
              <form key={status} action={setJobStatus}>
                <input type="hidden" name="id" value={job.id} />
                <input type="hidden" name="status" value={status} />
                <input type="hidden" name="previous" value={job.status} />
                <StatusButton label={label} tone={tone} />
              </form>
            ))}
          </div>
        </div>
      </div>

      {job.urgency === "emergency" && job.status === "new" && !ctx.company.is_demo && (
        <div role="alert" className="alert-box err">
          Emergency request. Confirm directly with the on-call team before promising a visit.
        </div>
      )}
      {sp.saved && !sp.error && !closed && job.scheduled_start && job.scheduled_end ?
        <div role="status" className="alert-box info">
          <strong>Saved in Ringer.</strong>{" "}
          {formatInTimeZone(new Date(job.scheduled_start),tz,"EEE, MMM d 'at' h:mm a")} to{" "}
          {formatInTimeZone(new Date(job.scheduled_end),tz,"EEE, MMM d 'at' h:mm a zzz")}
        </div> : <Notice sp={sp} />}
      {sp.dispatch && job.status === "dispatched" && (
        <div className="alert-box info" role="status">
          Marked on the way. {ctx.company.is_demo ? "Demo mode skips customer texts." :
            sp.dispatch === "accepted" ? "Twilio accepted the customer text. Delivery is unconfirmed." :
            "No new customer text confirmed. Check messaging settings and Twilio."}
        </div>
      )}
      {sp.sms === "accepted" && <div className="alert-box ok" role="status">Assignment saved. Twilio accepted the text. Delivery is unconfirmed.</div>}
      {(sp.sms === "unknown") && <div className="alert-box err" role="alert">Assignment saved. Could not confirm the text. Check Twilio before retrying.</div>}
      {sp.sms === "failed" && <div className="alert-box err" role="alert">Assignment saved. The job text failed. Check the mobile number before trying again.</div>}
      {sp.sms === "demo" && <div className="alert-box info" role="status">Assignment saved. Demo shops do not send crew texts.</div>}
      {sp.sms === "unconfigured" && <div className="alert-box info">Assignment saved. Texting is not configured.</div>}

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
              {reference && (
                <><dt>Demo booking code</dt>
                  <dd><strong>{reference.slice(0, 4)} {reference.slice(4)}</strong>
                    <div className="muted small">Use the booking name and call from the saved number. Keep this code private.</div>
                  </dd></>
              )}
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
                    <strong>{t.send_state === "accepted" ? "Accepted by Twilio · delivery unconfirmed"
                      : t.send_state === "failed" ? "Send failed"
                      : t.send_state === "pending" ? "Pending · verify before retrying"
                      : "Status unknown · check Twilio"}</strong>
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
              <CrewMessage
                key={job.worker?.id ?? "unassigned"}
                recipients={workers.map(w => ({ id: w.id, name: w.name, active: w.active, phone: fmtPhone(w.phone) }))}
                assigned={job.worker?.id ?? ""}
                canText={canText}
                message={jobCardText({
                  id: job.id, urgency: job.urgency, jobTypeLabel: jobType.label, summary: job.summary,
                  customerName: job.customer?.name ?? null, customerPhone: job.customer?.phone ?? null,
                  address: job.address, scheduledStart: job.scheduled_start, timezone: tz, source: job.source,
                })}
              />
            </form>
            {workers.length === 0 && <p className="muted" style={{ margin: 0 }}>No crew yet. <Link href="/dashboard/crew">Add your crew</Link>.</p>}
          </section>

          <section className="card stack">
            <h2>{job.scheduled_start ? "Reschedule" : "Book a time"}</h2>
            {checkable && <div className="stack">
              <p className="hint">Only Busy events on the connected primary Google calendar block a time. Other calendars shown alongside it are excluded.</p>
              <a href={`/dashboard/jobs/${job.id}?checkCalendar=1#calendar-check`} id="calendar-check">
                Check Google Calendar for the saved appointment
              </a>
              {report !== undefined && <div role="status" className="alert-box info">
                {!report ? "Could not check Google Calendar. Check the connection in Settings."
                  : !report.connected ? "Google Calendar is not connected."
                  : <>
                    <strong>{report.busy.length ? "Conflict detected" : "No other Busy event found"}</strong>
                    <p>{fmtWhen(job.scheduled_start!,tz)} to {formatInTimeZone(new Date(job.scheduled_end!),tz,"h:mm a zzz")}</p>
                    <p>Other overlapping events on the primary calendar — Busy {report.busy.length}, Free {report.free}.</p>
                    <p>{report.own ? "This job’s own event was excluded." : "This job’s event was not found in that window. Check sync in Settings."}</p>
                  </>}
              </div>}
            </div>}
            <form action={rescheduleJob} className="stack">
              <input type="hidden" name="id" value={job.id} />
              <VisitTime key={job.scheduled_start ?? "new"} zone={tz} hours={ctx.company.business_hours} duration={jobType.duration_minutes}
                day={job.scheduled_start ? formatInTimeZone(new Date(job.scheduled_start),tz,"yyyy-MM-dd") : ""}
                time={job.scheduled_start ? formatInTimeZone(new Date(job.scheduled_start),tz,"HH:mm") : ""} />
              <p className="hint" style={{ margin: 0 }}>Takes about {jobType.duration_minutes} minutes. We&apos;ll check it doesn&apos;t overlap another job.</p>
              <button className="btn secondary" type="submit">Save time</button>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
