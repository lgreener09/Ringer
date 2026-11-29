import Link from "next/link";
import { notFound } from "next/navigation";
import { getCtx, getThread } from "@/lib/dashboard/data";
import { replyToThread, setThreadStatus } from "../../actions";
import { Icon, Notice, fmtWhen } from "../../ui";

export default async function ThreadPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string; error?: string; demo?: string }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const ctx = await getCtx();
  const t = await getThread(ctx, id);
  if (!t) notFound();
  const tz = ctx.company.timezone;
  const signOff = ctx.company.reply_from_name ?? ctx.company.name;

  return (
    <div className="stack-lg" style={{ maxWidth: 820 }}>
      <div>
        <Link href="/dashboard/inbox" className="row small" style={{ textDecoration: "none", gap: 4 }}>
          <Icon name="back" size={16} /> Inbox
        </Link>
        <div className="spread" style={{ marginTop: 10 }}>
          <div>
            <h1>{t.subject ?? "(no subject)"}</h1>
            <p className="muted" style={{ margin: "4px 0 0" }}>
              {t.customer ? (
                <Link href={`/dashboard/customers/${t.customer.id}`}>{t.customer.name ?? t.customer.email}</Link>
              ) : "Unknown sender"}
              {t.customer?.email && t.customer.name ? ` · ${t.customer.email}` : ""}
            </p>
          </div>
          <div className="row">
            {t.job_id && <Link href={`/dashboard/jobs/${t.job_id}`} className="btn secondary">View job</Link>}
            <form action={setThreadStatus}>
              <input type="hidden" name="id" value={t.id} />
              {t.status === "closed" ? (
                <button className="btn secondary" name="status" value="needs_human">Reopen</button>
              ) : (
                <button className="btn secondary" name="status" value="closed">Mark done</button>
              )}
            </form>
          </div>
        </div>
      </div>

      <Notice sp={sp} />

      <div className="timeline">
        {t.messages.map((m, i) => (
          <div key={i} className={`msg${m.direction === "outbound" ? " out" : ""}`}>
            <div className="msg-head">
              {m.direction === "inbound" ? t.customer?.name ?? "Customer" : "Sent by Ringer"} · {fmtWhen(m.created_at, tz)}
            </div>
            <pre>{m.body}</pre>
          </div>
        ))}
      </div>

      <form action={replyToThread} className="card stack">
        <input type="hidden" name="id" value={t.id} />
        <h2>Reply</h2>
        <div>
          <label htmlFor="body">Your message</label>
          <textarea id="body" name="body" required defaultValue={`Hi ${t.customer?.name?.split(" ")[0] ?? "there"},\n\n\n\n${signOff}`} />
          <p className="hint">Sends from your shop&apos;s address. Their reply comes back to this inbox.</p>
        </div>
        <div>
          <button className="btn" type="submit">Send reply</button>
        </div>
      </form>
    </div>
  );
}
