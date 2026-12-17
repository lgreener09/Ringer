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
  const check = await checkGoogleWindow(company,start,end,excludeJobId);
  return check.busy;
}

export async function checkGoogleWindow(company:string, start:Date, end:Date, excludeJobId?:string) {
  if (!(start < end)) throw new Error("Invalid calendar window");
  const token = await access(company);
  if (!token) return {connected:false, own:false, free:0, busy:[] as [number,number][]};
  let own = false;
  let free = 0;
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
    for (const entry of data.items as Entry[]) {
      if (entry.status === "cancelled") continue;
      if (!entry.id) throw new Error("Missing calendar event id");
      const a = millis(entry.start,data.timeZone);
      const b = millis(entry.end,data.timeZone);
      if (a >= +end || b <= +start) continue;
      if (entry.id === skip) own = true;
      else if (entry.transparency === "transparent") free++;
      else busy.push([a,b]);
    }
    if (!data.nextPageToken) return {connected:true, own, free, busy};
    params.set("pageToken",data.nextPageToken);
  }
  throw new Error("Calendar result too large");
}
