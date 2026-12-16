import { after } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { access, enabled, google } from "./client";

type Work = {company_id:string; job_id:string; event_id:string; revision:string};
type Job = {status:string; summary:string; address:string|null; scheduled_start:string|null; scheduled_end:string|null;
  customer_id:string|null};
type Contact = {name:string|null; phone:string|null; email:string|null};
const clean = (s:string|null) => (s ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
export function eventFor(job:Job|null, customer:Contact|null) {
  if (!job || !job.scheduled_start || !job.scheduled_end || job.status==="cancelled" || job.status==="new") return null;
  return {
    summary:"Ringer • Service appointment", visibility:"private",
    description:[customer?.name,customer?.phone,customer?.email,job.summary].filter(Boolean)
      .map(s=>clean(s ?? null)).join("\n"),
    location:job.address ?? "", start:{dateTime:job.scheduled_start}, end:{dateTime:job.scheduled_end},
  };
}

// The mapping ID is generated in Postgres, stable across retries and moves.
export async function publish(token:string, id:string, event:ReturnType<typeof eventFor>) {
  const path="/"+id+"?sendUpdates=none";
  if (!event) {
    const res = await google(token,path,"DELETE");
    if (!res.ok && ![404,410].includes(res.status)) throw new Error("Calendar removal failed");
    return;
  }
  const res = await google(token,path,"PATCH",event);
  if (res.ok) return;
  if (res.status!==404 && res.status!==410) throw new Error("Calendar update failed");
  const created = await google(token,"?sendUpdates=none","POST",{id,...event});
  if (!created.ok) throw new Error("Calendar insert failed");
}

async function sync(row:Work) {
  const db=supabaseAdmin();
  const key={company_id:row.company_id,job_id:row.job_id,revision:row.revision};
  const claim = await db.from("google_job_sync").update({lease_until:new Date(Date.now()+90000).toISOString()})
    .match(key).eq("pending",true).lt("lease_until",new Date().toISOString()).select("revision").maybeSingle();
  if (!claim.data || claim.error) return;
  try {
    const token=await access(row.company_id);
    if (!token) return;
    const {data:job,error}=await db.from("jobs").select("status,summary,address,scheduled_start,scheduled_end,customer_id")
      .eq("company_id",row.company_id).eq("id",row.job_id).maybeSingle();
    if (error) throw error;
    let customer:Contact|null=null;
    if (job?.customer_id) {
      const contact=await db.from("customers").select("name,phone,email")
        .eq("company_id",row.company_id).eq("id",job.customer_id).maybeSingle();
      if (contact.error) throw contact.error;
      customer=contact.data;
    }
    const event=eventFor(job,customer);
    await publish(token,row.event_id.replaceAll("-",""),event);
    // A deleted Google ID may be tombstoned. Allocate a fresh one if the job reopens.
    if (!event) await db.from("google_job_sync").delete().match(key);
    else await db.from("google_job_sync").update({pending:false,lease_until:"-infinity"}).match(key);
  } catch {
    await db.from("google_job_sync").update({retry_at:new Date(Date.now()+300000).toISOString(),lease_until:"-infinity"}).match(key);
  }
}
export async function drain(company?:string,job?:string) {
  if (!enabled()) return;
  const now=new Date().toISOString();
  let query=supabaseAdmin().from("google_job_sync").select("company_id,job_id,event_id,revision")
    .eq("pending",true).lt("lease_until",now).order("retry_at").limit(8);
  if (company) query=query.eq("company_id",company);
  else query=query.lte("retry_at",now);
  if (job) query=query.eq("job_id",job);
  const {data,error}=await query;
  if (error) throw error;
  await Promise.all((data??[]).map(sync));
}
export function syncAfter(company:string,job?:string) {
  if (enabled()) after(async()=>{try { await drain(company,job); } catch { console.error("Calendar queue unavailable"); }});
}
