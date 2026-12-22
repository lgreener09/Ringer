import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { reviewCall } from "./actions";
import { fmtPhone } from "./ui";

const reasons: Record<string,string> = {
  possible_missed: "Possible missed call",
  unlinked_booking: "Booking attempted without a linked job",
  missing_report: "Call report overdue",
};

export async function CallReview({ company, timezone, compact = false }: {
  company: string; timezone: string; compact?: boolean;
}) {
  const result = await Promise.resolve().then(async () => {
    const db = await supabaseServer();
    return db.from("call_review")
    .select("id,company_id,first_seen,caller,reason", { count: "exact" }).eq("company_id", company)
    .order("first_seen", { ascending: true }).order("id", { ascending: true }).limit(compact ? 1 : 20);
  }).catch(() => null);
  if (!result || result.error || !Array.isArray(result.data) || result.count == null || !Number.isSafeInteger(result.count) || result.count < 0 ||
      result.data.some(row => typeof row?.id !== "string" || !row.id.trim() || row.id !== row.id.trim() || row.company_id !== company) ||
      new Set(result.data.map(row => row.id)).size !== result.data.length ||
      result.data.length !== Math.min(result.count, compact ? 1 : 20)) return <div role="alert" className="alert-box err">Call monitoring unavailable. Check your call logs directly.</div>;
  const { data, count } = result;
  if (!data.length) return null;
  if (compact) return <div className="alert-box info row" role="status">
    <strong>{count} {count === 1 ? "call needs" : "calls need"} review</strong>
    <Link href="/dashboard/calls">Review calls</Link>
  </div>;
  function displayTime(value: string) {
    // Never infer server-local time for a call without an explicit offset.
    if (typeof value !== "string" || !/(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return "Time unavailable";
    const date = new Date(value);
    if (!Number.isFinite(+date)) return "Time unavailable";
    try {
      return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "short", day: "numeric",
        hour: "numeric", minute: "2-digit", timeZoneName: "shortOffset" }).format(date);
    } catch {
      return date.toISOString().slice(0,16).replace("T", " ") + " UTC";
    }
  }
  return <section className="card stack" style={{marginBottom:16}}>
    <h2>Needs review ({count})</h2>
    <p className="muted">Check existing jobs before calling back or booking. Reviewing clears the flag without contacting anyone.</p>
    {data.map(row => <form key={row.id} action={reviewCall} className="spread" style={{flexWrap:"wrap",gap:10}}>
      <input type="hidden" name="id" value={row.id}/>
      <div style={{minWidth:0,overflowWrap:"anywhere"}}>
        <strong>{typeof row.reason === "string" && Object.hasOwn(reasons, row.reason) ? reasons[row.reason] : "Call needs review"}</strong>
        <div>{typeof row.caller === "string" && fmtPhone(row.caller) || "Unknown number"} · {displayTime(row.first_seen)}</div>
      </div>
      <button className="btn secondary" style={{minHeight:44}}>Mark reviewed</button>
    </form>)}
    {(count ?? 0)>20 && <p>Showing the oldest 20. Review a call to see the next one.</p>}
  </section>;
}
