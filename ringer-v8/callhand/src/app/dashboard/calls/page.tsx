import { CallReview } from "../call-review";
import { getCtx, listCalls } from "@/lib/dashboard/data";
import { CallItem, Empty, PageHead, Tabs } from "../ui";

const TABS = [
  { id: "all", label: "All calls" },
  { id: "jobs", label: "Became jobs" },
  { id: "messages", label: "Messages only" },
] as const;

export default async function Calls({ searchParams }: { searchParams: Promise<{ tab?: string; review?: string }> }) {
  const sp = await searchParams;
  const tab = TABS.find((t) => t.id === sp.tab)?.id ?? "all";
  const ctx = await getCtx();
  const calls = await listCalls(ctx, tab).catch(() => null);

  return (
    <div>
      <PageHead title="Calls" sub="Review flagged calls and open linked jobs for details." />
      {sp.review === "failed" && <div role="alert" className="alert-box err">Could not mark the call reviewed. Try again.</div>}
      {!ctx.preview && <CallReview company={ctx.company.id} timezone={ctx.company.timezone}/>}
      <Tabs items={TABS.map((t) => ({ href: `/dashboard/calls?tab=${t.id}`, label: t.label, active: t.id === tab }))} />
      <div className="list">
        {calls === null ? (
          <div className="alert-box err row" role="alert" style={{ flexWrap: "wrap" }}>
            <span>Call history is unavailable. Reload it before booking to avoid a duplicate.</span>
            <a className="btn secondary" style={{ minHeight: 44 }} href={`/dashboard/calls?tab=${tab}`}>Retry call history</a>
          </div>
        ) : calls.length ? (
          calls.map((c) => <CallItem key={c.id} call={c} />)
        ) : (
          <Empty title={tab === "all" ? "No calls yet" : "No matching calls"}>
            {tab === "all" ? "Calls appear here after RINGER receives them." : "Check All calls for other recent activity."}
          </Empty>
        )}
      </div>
    </div>
  );
}
