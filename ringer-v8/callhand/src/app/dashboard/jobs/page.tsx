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

export default async function Jobs({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const sp = await searchParams;
  const tab = (TABS.find((t) => t.id === sp.tab)?.id ?? "open") as JobTab;
  const ctx = await getCtx();
  const jobs = await listJobs(ctx, tab, sp.q);
  const pack = getTradePack(ctx.company.trade_pack);
  const qs = (t: string) => `/dashboard/jobs?tab=${t}${sp.q ? `&q=${encodeURIComponent(sp.q)}` : ""}`;

  return (
    <div>
      <PageHead title="Jobs" sub="Every job from calls, emails and ones you add yourself.">
        <Link href="/dashboard/jobs/new" className="btn"><Icon name="plus" size={16} /> New job</Link>
      </PageHead>

      <Tabs items={TABS.map((t) => ({ href: qs(t.id), label: t.label, active: t.id === tab }))} />

      <form className="search" role="search">
        <input type="hidden" name="tab" value={tab} />
        <label htmlFor="job-q" style={{ position: "absolute", left: -10000 }}>Search jobs</label>
        <input id="job-q" name="q" defaultValue={sp.q ?? ""} placeholder="Search by problem or address" />
        <button className="btn secondary" type="submit">Search</button>
      </form>

      <div className="list">
        {jobs.length ? (
          jobs.map((j) => <JobItem key={j.id} job={j} tz={ctx.company.timezone} pack={pack} />)
        ) : (
          <Empty title={sp.q ? "No matches" : "Nothing here"}>{sp.q ? "Try a different search." : EMPTY[tab]}</Empty>
        )}
      </div>
    </div>
  );
}
