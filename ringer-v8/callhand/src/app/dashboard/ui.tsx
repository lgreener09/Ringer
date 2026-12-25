import Link from "next/link";
import { formatInTimeZone } from "date-fns-tz";
import { formatDistanceToNowStrict } from "date-fns";
import type { Call, Job, Thread } from "@/lib/dashboard/types";
import { getJobType, type TradePack } from "@/lib/trade-packs";

// ---------- Formatting ----------

export function fmtTime(iso: string, tz: string) {
  return formatInTimeZone(new Date(iso), tz, "h:mm a");
}
export function fmtDay(iso: string, tz: string) {
  const d = formatInTimeZone(new Date(iso), tz, "yyyy-MM-dd");
  const today = formatInTimeZone(new Date(), tz, "yyyy-MM-dd");
  const tomorrow = formatInTimeZone(new Date(Date.now() + 86_400_000), tz, "yyyy-MM-dd");
  if (d === today) return "Today";
  if (d === tomorrow) return "Tomorrow";
  return formatInTimeZone(new Date(iso), tz, "EEE MMM d");
}
export function fmtWhen(iso: string, tz: string) {
  return `${fmtDay(iso, tz)}, ${fmtTime(iso, tz)}`;
}
export function ago(iso: string) {
  return `${formatDistanceToNowStrict(new Date(iso))} ago`;
}
export function fmtPhone(p: string | null | undefined) {
  if (!p) return "";
  const d = p.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p;
}
export function fmtDuration(s: number | null) {
  if (!s) return "";
  const m = Math.floor(s / 60);
  return m ? `${m}m ${s % 60}s` : `${s}s`;
}

// ---------- Icons ----------

const PATHS: Record<string, string> = {
  home: "M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z",
  jobs: "M4 7h16v13H4z M9 7V4h6v3 M4 12h16",
  phone: "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2",
  mail: "M4 6h16v12H4z M4 7l8 6 8-6",
  users: "M16 20v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M22 20v-1a4 4 0 0 0-3-3.9 M16 3.1a4 4 0 0 1 0 7.8",
  truck: "M2 6h11v10H2z M13 9h4l4 4v3h-8 M6 18.5a1.5 1.5 0 1 0 0-.01 M17 18.5a1.5 1.5 0 1 0 0-.01",
  card: "M3 6h18v12H3z M3 10h18 M7 15h4",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6 M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  file: "M6 3h9l4 4v14H6z M14 3v5h5 M9 13h7 M9 17h7",
  help: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3 M12 17h.01",
  plus: "M12 5v14 M5 12h14",
  pin: "M12 21s-7-6.5-7-12a7 7 0 0 1 14 0c0 5.5-7 12-7 12z M12 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4",
  check: "M5 12l5 5L20 7",
  back: "M15 18l-6-6 6-6",
  alert: "M12 9v4 M12 17h.01 M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
};

export function Icon({ name, size = 18 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name] ?? PATHS.help} />
    </svg>
  );
}

// ---------- Pieces ----------

export function PageHead({ title, sub, children }: { title: string; sub?: string; children?: React.ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {children && <div className="row">{children}</div>}
    </div>
  );
}

export function UrgencyBadge({ u }: { u: string }) {
  const label = u === "emergency" ? "Emergency" : u === "urgent" ? "Urgent" : "Routine";
  return <span className={`badge ${u}`}>{label}</span>;
}

const STATUS_LABEL: Record<string, string> = {
  new: "Call back",
  scheduled: "Booked",
  dispatched: "On the way",
  done: "Done",
  cancelled: "Cancelled",
};
export function StatusBadge({ s }: { s: string }) {
  const cls = s === "new" ? "urgent" : s === "done" ? "routine" : s === "cancelled" ? "neutral" : "brand";
  return <span className={`badge ${cls}`}>{STATUS_LABEL[s] ?? s}</span>;
}

const SOURCE_LABEL: Record<string, string> = { call: "Phone", email: "Email", manual: "Added by you" };
export function sourceLabel(s: string) {
  return SOURCE_LABEL[s] ?? s;
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children}
    </div>
  );
}

export function Notice({ sp }: { sp: { saved?: string; error?: string; demo?: string } }) {
  if (sp.demo) return <div className="alert-box info">Demo mode: changes aren&apos;t saved.</div>;
  if (sp.error) return <div className="alert-box err" role="alert">{sp.error}</div>;
  if (sp.saved) return <div className="alert-box ok" role="status">Saved.</div>;
  return null;
}

export function Tabs({ items }: { items: { href: string; label: string; active: boolean; count?: number }[] }) {
  return (
    <nav className="tabs" aria-label="Filter">
      {items.map((t) => (
        <Link key={t.href} href={t.href} className="tab" aria-current={t.active ? "page" : undefined}>
          {t.label}
          {t.count !== undefined && <span className="n">{t.count}</span>}
        </Link>
      ))}
    </nav>
  );
}

export function JobItem({ job, tz, pack }: { job: Job; tz: string; pack: TradePack }) {
  return (
    <Link href={`/dashboard/jobs/${job.id}`} className="item">
      <div className="item-when">
        {job.scheduled_start ? (
          <>
            {fmtTime(job.scheduled_start, tz)}
            <span className="muted">{fmtDay(job.scheduled_start, tz)}</span>
          </>
        ) : (
          <>
            ASAP
            <span className="muted">{ago(job.created_at)}</span>
          </>
        )}
      </div>
      <div>
        <div className="item-title">
          {getJobType(pack, job.job_type).label}
          <UrgencyBadge u={job.urgency} />
        </div>
        <div className="item-sub">{job.summary}</div>
        <div className="item-meta">
          {[job.customer?.name, fmtPhone(job.customer?.phone), job.address].filter(Boolean).join(" · ")}
        </div>
      </div>
      <div className="item-side">
        {job.scheduled_start && ["scheduled", "dispatched"].includes(job.status) && new Date(job.scheduled_start).getTime() < Date.now() ? (
          <span className="badge urgent" title="Appointment start time has passed; verify its status">Overdue · review</span>
        ) : null}
        <StatusBadge s={job.status} />
        <span className="muted small">{job.worker?.name ?? "Unassigned"}</span>
      </div>
    </Link>
  );
}

export function CallItem({ call }: { call: Call }) {
  const inner = (
    <>
      <div className="item-when">
        {ago(call.created_at)}
        <span className="muted">{fmtDuration(call.duration_seconds)}</span>
      </div>
      <div>
        <div className="item-title">{fmtPhone(call.from_number) || "Unknown number"}</div>
        <div className="item-sub">{call.summary ?? "No summary"}</div>
      </div>
      <div className="item-side">
        {call.job_id ? <span className="badge brand">Job created</span> : <span className="badge neutral">Message</span>}
      </div>
    </>
  );
  return call.job_id ? (
    <Link href={`/dashboard/jobs/${call.job_id}`} className="item">{inner}</Link>
  ) : (
    <div className="item">{inner}</div>
  );
}

const THREAD_LABEL: Record<string, [string, string]> = {
  needs_human: ["Needs you", "urgent"],
  open: ["Waiting on customer", "neutral"],
  booked: ["Booked", "brand"],
  closed: ["Done", "routine"],
};
export function ThreadItem({ t }: { t: Thread }) {
  const last = t.messages[t.messages.length - 1];
  const [label, cls] = THREAD_LABEL[t.status] ?? [t.status, "neutral"];
  return (
    <Link href={`/dashboard/inbox/${t.id}`} className="item">
      <div className="item-when">{ago(t.updated_at)}</div>
      <div>
        <div className="item-title">{t.customer?.name ?? t.customer?.email ?? "Unknown sender"}</div>
        <div className="item-sub">
          <strong>{t.subject ?? "(no subject)"}</strong>
          {last ? ` · ${last.body}` : ""}
        </div>
      </div>
      <div className="item-side">
        <span className={`badge ${cls}`}>{label}</span>
      </div>
    </Link>
  );
}
