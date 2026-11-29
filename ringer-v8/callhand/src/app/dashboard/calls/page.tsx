import { getCtx, listCalls } from "@/lib/dashboard/data";
import { CallItem, Empty, PageHead, Tabs } from "../ui";

const TABS = [
  { id: "all", label: "All calls" },
  { id: "jobs", label: "Became jobs" },
  { id: "messages", label: "Messages only" },
] as const;

export default async function Calls({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const sp = await searchParams;
  const tab = TABS.find((t) => t.id === sp.tab)?.id ?? "all";
  const ctx = await getCtx();
  const calls = await listCalls(ctx, tab);

  return (
    <div>
      <PageHead title="Calls" sub="Every call your Ringer line answered, with a summary. Tap one to see the job, transcript and recording." />
      <Tabs items={TABS.map((t) => ({ href: `/dashboard/calls?tab=${t.id}`, label: t.label, active: t.id === tab }))} />
      <div className="list">
        {calls.length ? (
          calls.map((c) => <CallItem key={c.id} call={c} />)
        ) : (
          <Empty title="No calls yet">Once call forwarding is on, every answered call shows up here.</Empty>
        )}
      </div>
    </div>
  );
}
