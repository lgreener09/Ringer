import Link from "next/link";
import { getCtx, listJobs, type JobTab } from "@/lib/dashboard/data";
import { getTradePack } from "@/lib/trade-packs";
import { Empty, Icon, JobItem, PageHead, Tabs } from "../ui";

const TABS: { id: JobTab; label: string }[] = [
  { id: "open", label: "Open" },
  { id: "today", label: "Today" },
  { id: "upcoming", label: "Upcoming" },
  { id: "done", label: "Done" },
];

const EMPTY: Record<JobTab, string> = {
  open: "No open jobs. New calls and emails will show up here.",
  today: "Nothing scheduled for today.",
  upcoming: "Nothing booked after today yet.",
  done: "Finished and cancelled jobs will show up here.",
};

export default async function Jobs({ searchParams }: { searchParams: Promise<{ tab?: string | string[]; q?: string | string[] }> }) {
  const sp = await searchParams;
  const tab = (TABS.find((t) => t.id === sp.tab)?.id ?? "open") as JobTab;
  const ctx = await getCtx();
  const ambiguous = Array.isArray(sp.q) || Array.isArray(sp.tab);
  const query = typeof sp.q === "string" ? sp.q : "";
  const jobs = ambiguous ? null : await listJobs(ctx, tab, query).catch(() => null);
  const pack = getTradePack(ctx.company.trade_pack);
  const qs = (t: string) => `/dashboard/jobs?tab=${t}${query ? `&q=${encodeURIComponent(query)}` : ""}`;

  return (
    <div>
      <PageHead title="Jobs" sub="Every job from calls, emails and ones you add yourself.">
        <Link href="/dashboard/jobs/new" className="btn"><Icon name="plus" size={16} /> New job</Link>
      </PageHead>

      <Tabs items={TABS.map((t) => ({ href: qs(t.id), label: t.label, active: t.id === tab }))} />

      <form className="search" role="search">
        <input type="hidden" name="tab" value={tab} />
        <label htmlFor="job-q" style={{ position: "absolute", left: -10000 }}>Search jobs</label>
        <input id="job-q" name="q" defaultValue={query} placeholder="Search by problem or address" />
        <button className="btn secondary" type="submit">Search</button>
      </form>

      <div className="list">
        {jobs === null ? (
          <div role="alert" className="alert-box err row" style={{ flexWrap: "wrap" }}>
            <span>{ambiguous ? "Multiple filters received. Select one tab and search again."
              : "Jobs unavailable. Check the schedule before creating another booking."}</span>
            <a className="btn secondary" style={{ minHeight: 44 }} href={ambiguous ? "/dashboard/jobs" : qs(tab)}>
              {ambiguous ? "Reset filters" : "Retry jobs"}
            </a>
          </div>
        ) : jobs.length ? (
          jobs.map((j) => <JobItem key={j.id} job={j} tz={ctx.company.timezone} pack={pack} />)
        ) : (
          <Empty title={query ? "No matches" : "Nothing here"}>{query ? "Try a different search." : EMPTY[tab]}</Empty>
        )}
      </div>
    </div>
  );
}
