import Link from "next/link";
import { getCtx, listWorkers, listJobs } from "@/lib/dashboard/data";
import { getPlan } from "@/lib/plans";
import { RemoveButton } from "./remove-button";
import { addWorker, removeWorker, setWorkerActive } from "../actions";
import { Empty, Notice, PageHead, fmtPhone } from "../ui";

export default async function Crew({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string; demo?: string; limit?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const [workers, open] = await Promise.all([listWorkers(ctx), listJobs(ctx, "open")]);
  const plan = getPlan(ctx.company.plan);
  const activeCount = workers.filter((w) => w.active).length;
  const atLimit = plan.maxWorkers !== null && activeCount >= plan.maxWorkers;
  const load = (id: string) => open.filter((j) => j.worker?.id === id).length;

  return (
    <div className="stack-lg" style={{ maxWidth: 860 }}>
      <PageHead
        title="Crew"
        sub="Assign jobs to active crew members. Pause a member to free up a spot without losing their history."
      />
      <Notice sp={sp} />
      {sp.limit && (
        <div className="alert-box err">
          Your {plan.name} plan includes {sp.limit} crew member{sp.limit === "1" ? "" : "s"}. <Link href="/dashboard/billing">Upgrade</Link> to add more.
        </div>
      )}

      <div className="list">
        {workers.length ? (
          workers.map((w) => (
            <div key={w.id} className="item">
              <div className="item-when">
                {load(w.id)} open
                <span className="muted">job{load(w.id) === 1 ? "" : "s"}</span>
              </div>
              <div>
                <div className="item-title">
                  {w.name}
                  {!w.active && <span className="badge neutral">Paused</span>}
                </div>
                <div className="item-meta">{fmtPhone(w.phone)}</div>
              </div>
              <div className="item-side" style={{ flexWrap: "wrap" }}>
                <div className="row">
                  <form action={setWorkerActive}>
                    <input type="hidden" name="id" value={w.id} />
                    <input type="hidden" name="active" value={w.active ? "false" : "true"} />
                    <button className="btn secondary sm" type="submit">{w.active ? "Pause texts" : "Resume texts"}</button>
                  </form>
                  {!load(w.id) && (
                    <form action={removeWorker}>
                      <input type="hidden" name="id" value={w.id} />
                      <RemoveButton name={w.name} phone={fmtPhone(w.phone)} />
                    </form>
                  )}
                </div>
                {load(w.id) > 0 && <Link className="small" href="/dashboard/jobs">Reassign open jobs to remove</Link>}
              </div>
            </div>
          ))
        ) : (
          <Empty title="No crew yet">Add the people who should get job texts.</Empty>
        )}
      </div>

      <form action={addWorker} className="card stack">
        <div className="spread">
          <h2>Add a crew member</h2>
          <span className="muted">
            {activeCount} of {plan.maxWorkers ?? "unlimited"} on your {plan.name} plan
          </span>
        </div>
        <div className="field-grid">
          <div>
            <label htmlFor="wn">Name</label>
            <input id="wn" name="name" required disabled={atLimit} />
          </div>
          <div>
            <label htmlFor="wp">Mobile</label>
            <input id="wp" name="phone" type="tel" required placeholder="416 555 0123" disabled={atLimit} />
          </div>
        </div>
        <div>
          {atLimit ? (
            <Link href="/dashboard/billing" className="btn">View plan options</Link>
          ) : (
            <button className="btn" type="submit">Add to crew</button>
          )}
        </div>
      </form>
    </div>
  );
}
