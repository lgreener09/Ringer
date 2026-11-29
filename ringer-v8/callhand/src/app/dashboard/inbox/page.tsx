import { getCtx, listThreads } from "@/lib/dashboard/data";
import { inboundAddress } from "@/lib/email";
import { Empty, PageHead, Tabs, ThreadItem } from "../ui";

export default async function Inbox({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const sp = await searchParams;
  const tab = sp.tab === "all" ? "all" : "attention";
  const ctx = await getCtx();
  const [threads, attention] = await Promise.all([listThreads(ctx, tab), listThreads(ctx, "attention")]);
  let address = "";
  try {
    address = inboundAddress(ctx.company.slug);
  } catch {
    address = `jobs+${ctx.company.slug}@…`;
  }

  return (
    <div>
      <PageHead
        title="Inbox"
        sub="Customer emails. Ringer answers service requests itself and sends you the rest: billing questions, complaints and anything unusual."
      />
      <Tabs
        items={[
          { href: "/dashboard/inbox", label: "Needs you", active: tab === "attention", count: attention.length },
          { href: "/dashboard/inbox?tab=all", label: "All emails", active: tab === "all" },
        ]}
      />
      <div className="list">
        {threads.length ? (
          threads.map((t) => <ThreadItem key={t.id} t={t} />)
        ) : tab === "attention" ? (
          <Empty title="Nothing needs you">Ringer is handling your emails.</Empty>
        ) : (
          <Empty title="No emails yet">
            Forward your business email to <strong style={{ display: "inline" }}>{address}</strong> to turn this on.
          </Empty>
        )}
      </div>
    </div>
  );
}
