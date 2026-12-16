import { config } from "@/lib/google/client";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";

const notices: Record<string,string> = {
  error: "Connection failed. Check the account permissions and try again.",
  connected: "Connected. Upcoming appointments are queued for sync.",
  disconnected: "Disconnected. Existing Google events remain on the calendar.",
  retry: "Sync requested. Refresh to see the latest count.",
};

async function state(companyId:string) {
  config();
  const db=supabaseAdmin();
  const connection=await db.from("google_connections").select("connected_at").eq("company_id",companyId).maybeSingle();
  if (connection.error) throw connection.error;
  if (!connection.data) return {connected:false, pending:0};
  const {count,error}=await db.from("google_job_sync").select("job_id",{count:"exact",head:true})
    .eq("company_id",companyId).eq("pending",true);
  if (error) throw error;
  return {connected:true,pending:count??0};
}
export async function GoogleCalendar({companyId,preview,result}:{companyId:string;preview:boolean;result?:string}) {
  const membership=preview ? null : (await (await supabaseServer()).from("company_members")
    .select("role").eq("company_id",companyId).maybeSingle()).data;
  const owner=membership?.role==="owner";
  const status=owner ? await state(companyId).catch(()=>null) : null;
  return <section className="card stack" id="calendar">
    <h2>Google Calendar</h2>
    {result && Object.hasOwn(notices,result) && <div role="status" className="alert-box info">{notices[result]}</div>}
    <p style={{margin:0}}>Ringer checks busy times on your primary Google Calendar. New and upcoming appointments include customer contact details, the service address and job notes. Move or cancel jobs in Ringer to update Google.</p>
    {preview ? <p>Sign in to your shop to connect.</p> : !owner ? <p>Only the shop owner can manage this connection.</p>
    : !status ? <p className="muted">Calendar setup is pending. Contact Ringer to enable it.</p>
    : <form action="/api/google/calendar" method="post" className="stack">
      {status.connected ? <>
        <strong>Connected · {status.pending ? status.pending + " updates pending" : "Up to date"}</strong>
        <p className="hint">Disconnecting stops sync and removes Ringer’s saved access token. Events already in Google stay there.</p>
        <div className="row">
          {status.pending>0 && <button className="btn" name="action" value="retry">Retry sync</button>}
          <button className="btn secondary" name="action" value="disconnect">Disconnect</button>
        </div>
      </> : <>
        <p className="hint">Choose a business account. Check who has access to the calendar before sharing customer information.</p>
        <div><button className="btn" name="action" value="connect">Connect Google Calendar</button></div>
      </>}
    </form>}
  </section>;
}
