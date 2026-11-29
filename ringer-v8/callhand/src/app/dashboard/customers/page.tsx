import Link from "next/link";
import { getCtx, listCustomers } from "@/lib/dashboard/data";
import { Empty, PageHead, ago, fmtPhone } from "../ui";

export default async function Customers({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const customers = await listCustomers(ctx, sp.q);

  return (
    <div>
      <PageHead title="Customers" sub="Everyone who has called or emailed, with their job history." />
      <form className="search" role="search">
        <label htmlFor="cq" style={{ position: "absolute", left: -10000 }}>Search customers</label>
        <input id="cq" name="q" defaultValue={sp.q ?? ""} placeholder="Search by name, phone or email" />
        <button className="btn secondary" type="submit">Search</button>
      </form>
      <div className="list">
        {customers.length ? (
          customers.map((c) => (
            <Link key={c.id} href={`/dashboard/customers/${c.id}`} className="item">
              <div className="item-when">
                {c.job_count} job{c.job_count === 1 ? "" : "s"}
                <span className="muted">{c.last_job_at ? `last ${ago(c.last_job_at)}` : "no jobs yet"}</span>
              </div>
              <div>
                <div className="item-title">{c.name ?? "Unnamed customer"}</div>
                <div className="item-meta">{[fmtPhone(c.phone), c.email].filter(Boolean).join(" · ")}</div>
              </div>
              <div className="item-side" />
            </Link>
          ))
        ) : (
          <Empty title={sp.q ? "No matches" : "No customers yet"}>
            {sp.q ? "Try a different search." : "Customers are added automatically when they call or email."}
          </Empty>
        )}
      </div>
    </div>
  );
}
