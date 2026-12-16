import { fromZonedTime } from "date-fns-tz";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { access, google } from "./client";

type Time = {dateTime?: string; date?: string};
type Entry = {id:string; status?:string; transparency?:string; start:Time; end:Time};
function millis(t:Time, zone:string) {
  const n = t.dateTime ? Date.parse(t.dateTime) : +fromZonedTime(t.date+"T00:00:00",zone);
  if (!Number.isFinite(n)) throw new Error("Invalid calendar interval");
  return n;
}
export function intervals(entries:Entry[], zone:string, skip?:string): [number,number][] {
  return entries.filter(e => e.id !== skip && e.status !== "cancelled" && e.transparency !== "transparent")
    .map(e => [millis(e.start,zone),millis(e.end,zone)]);
}
export async function calendarBusy(company:string, start:Date, end:Date, excludeJobId?:string) {
  const token = await access(company);
  if (!token) return [];
  let skip: string | undefined;
  if (excludeJobId) {
    const {data,error} = await supabaseAdmin().from("google_job_sync").select("event_id")
      .eq("company_id",company).eq("job_id",excludeJobId).maybeSingle();
    if (error) throw error;
    skip = data?.event_id?.replaceAll("-","");
  }
  const params = new URLSearchParams({timeMin:start.toISOString(),timeMax:end.toISOString(),
    singleEvents:"true",maxResults:"2500",fields:"nextPageToken,timeZone,items(id,start,end,status,transparency)"});
  const busy: [number,number][] = [];
  for (let page=0;page<20;page++) {
    const response = await google(token,"?"+params);
    if (!response.ok) throw new Error("Cannot verify Google Calendar");
    const data = await response.json();
    if (!Array.isArray(data.items) || !data.timeZone) throw new Error("Incomplete availability");
    busy.push(...intervals(data.items,data.timeZone,skip));
    if (!data.nextPageToken) return busy;
    params.set("pageToken",data.nextPageToken);
  }
  throw new Error("Calendar result too large");
}
