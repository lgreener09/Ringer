"use client";

import { useReducer } from "react";
import { directory, followUps, handoff, overdue, overdueMinutes, health, history, newDesk, operate, route, sampleRates, totals } from "@/lib/connect-preview";
import { providers } from "@/lib/phone-rehearsal";

const money = (cents: number) => "$" + (cents / 100).toFixed(2);
const touch = { minHeight: 44, whiteSpace: "normal" } as const;

export default function Operations() {
  const [desk, send] = useReducer(operate, undefined, newDesk);
  const lines = directory(desk);
  const rows = history(desk);
  const cost = totals(desk);
  const open = followUps(desk);
  const reviewed = followUps(desk, true);
  const shift = handoff(desk);
  function updates(row: (typeof rows)[number]) {
    const context = " for " + providers[row.provider] + " " + row.id;
    const event = { id: row.id, number: row.number, provider: row.provider, seconds: row.seconds };
    const canDrop = row.outcome === "Connected" || row.outcome === "Emergency follow-up";
    const canEscalate = !row.emergency && (row.reviewed || row.outcome === "Connected");
    return <>
      {row.interruptedAt !== undefined && <p>Disconnect reported at minute {row.interruptedAt}</p>}
      {row.escalatedAt !== undefined && <p>Emergency reported at minute {row.escalatedAt}</p>}
      {(canDrop || canEscalate) && <div className="row">
        {canDrop && <button className="btn secondary" style={touch} aria-label={"Report late disconnect" + context}
          onClick={()=>send({type:"attempt",event,snapshot:row,interrupted:true})}>Report late disconnect</button>}
        {canEscalate && <button className="btn secondary" style={touch} aria-label={"Report late emergency" + context}
          onClick={()=>send({type:"attempt",event,snapshot:row,emergency:true,unanswered:row.seconds===0})}>Report late emergency</button>}
      </div>}
    </>;
  }
  function task(row: (typeof open)[number]) {
    const label = row.reviewed ? "Reopen" : !row.emergency ? "Mark reviewed" :
      row.acknowledgedAt === null ? "Acknowledge" : "Resolve emergency";
    const context = " " + providers[row.provider] + " " + row.id;
    function handleTask() {
      if (row.reviewed || !row.emergency) send({type:"review",row,reviewed:!row.reviewed});
      else send({ type: row.acknowledgedAt === null ? "acknowledge" : "resolve", row });
    }
    return <div className="spread" key={row.provider + row.id} style={{ paddingBlock: 8, flexWrap: "wrap", gap: 8 }}>
      <div>
        {row.emergency && <p className={row.reviewed ? "muted" : "alert-box err"}>
          <strong>{overdue(desk,row) ? "Overdue emergency" : "Emergency"}</strong>
          {" · "}{row.reviewed ? "Resolved" : row.acknowledgedAt === null ? "Needs acknowledgement" : "Acknowledged at minute " + row.acknowledgedAt}
        </p>}
        <strong>{providers[row.provider]} · {row.outcome}</strong>
        {updates(row)}
        <div className="muted">{row.id} · {desk.minute - row.minute} min ago</div>
      </div>
      <div className="row">
        {!row.reviewed && !row.emergency && <button className="btn secondary" style={touch}
          aria-label={"Flag emergency" + context} onClick={()=>send({type:"flag",row})}>Flag emergency</button>}
        <button className="btn secondary" style={touch} aria-label={label + context} onClick={handleTask}>{label}</button>
      </div>
    </div>;
  }
  return (
    <main className="stack-lg" style={{ maxWidth: 820, overflowWrap: "anywhere" }}>
      <a href="/dashboard/settings/phone-preview">← Phone setup preview</a>
      <div className="stack">
        <h1>RINGER Connect</h1>
        <p className="alert-box info">Simulation only · {desk.shop}. Both numbers are fictional. Nothing here contacts a carrier, places a call or changes your account.</p>
      </div>
      <section className="card stack">
        <h2>Shift handoff</h2>
        <div role="status" className={shift.overdue ? "alert-box err" : "stack"}>
          <strong>{shift.urgent} open emergencies · {shift.routine} other follow-ups</strong>
          <p>{shift.unacknowledged} need acknowledgement · {shift.overdue} overdue</p>
          {shift.oldestUrgentMinutes !== null && <p>Oldest open emergency · {shift.oldestUrgentMinutes} min</p>}
        </div>
        <p className="muted">Open emergencies are flagged immediately and marked overdue after {overdueMinutes} demo minutes. No alerts are sent.</p>
        <a href="#follow-ups">Review follow-ups</a>
      </section>
      <section className="card stack">
        <h2>Line health</h2>
        <p className="muted">Demo clock · {desk.minute} min. Checks expire after five minutes. Try an outage, then test each line. Calls stay on the number dialled.</p>
        <div className="row">
          <button className="btn secondary" style={touch} onClick={()=>send({type:"minute"})}>Advance 1 minute</button>
          <button className="btn secondary" style={touch} onClick={()=>send({type:"advance"})}>Advance 5 minutes</button>
        </div>
        <div className="grid-2">
          {lines.map(line=>{
            const provider = line.provider;
            const rate = sampleRates[provider];
            const status = health(desk,provider);
            const probe = desk.probes[provider];
            const outage = desk.outages[provider];
            return <section className="card stack" key={line.number} style={{ minWidth: 0 }}>
              <h3>{providers[provider]}</h3>
              <p>{line.number} · {line.enabled ? "Enabled" : "Paused"}</p>
              <p className={"alert-box "+(status==="Healthy"?"ok":"err")} role="status">
                {status} · {probe ? "Checked at minute "+probe.minute : "No check"}
              </p>
              {outage && <div className="stack" role="status">
                <strong>Outage open for {desk.minute - outage.since} min</strong>
                <p>{status === "Recovering"
                  ? probe?.minute === desk.minute
                    ? "First check passed. Advance one minute before checking again."
                    : "Run the second healthy check before the first expires."
                  : "Keep the original line. Recovery requires two healthy checks 1 to 4 minutes apart."}</p>
              </div>}
              <div className="row">
                <button className="btn secondary" style={touch} onClick={()=>send({type:"probe",provider,up:false})}>Simulate outage</button>
                <button className="btn secondary" style={touch} onClick={()=>send({type:"probe",provider,up:true})}>Simulate healthy check</button>
              </div>
              <p role="status"><strong>Number assignment</strong> · {line.assignment}</p>
              {line.assignment !== "Matched" && <p className="alert-box err">Hold this line. Check the original assignment before retrying. No replacement will be ordered.</p>}
              <div className="row">
                <button className="btn secondary" style={touch} onClick={()=>send({type:"verify",number:line.number,scenario:"delay"})}>
                  {provider === "twilio" ? "Simulate timeout" : "Simulate pending order"}
                </button>
                <button className="btn secondary" style={touch} onClick={()=>send({type:"verify",number:line.number,scenario:"mismatch"})}>Simulate wrong number</button>
                <button className="btn secondary" style={touch} onClick={()=>send({type:"verify",number:line.number,scenario:"match"})}>Simulate verified match</button>
              </div>
              <p><strong>Route</strong> · {route(desk,line)==="Connected" ? "Ready for the shop assistant" : route(desk,line)}</p>
              <p className="muted">{money(rate.line)}/month + {money(rate.minute)}/min CAD</p>
              <div className="row">
                <button className="btn" style={touch} onClick={()=>send({type:"attempt",event:{
                  provider,number:line.number,seconds:150,id:"demo-"+desk.entries.length
                }})}>Test 2 min 30 sec</button>
                {route(desk,line)==="Connected" && <button className="btn secondary" style={touch} onClick={()=>send({type:"attempt",interrupted:true,event:{
                  provider,number:line.number,seconds:30,id:"demo-"+desk.entries.length
                }})}>Simulate dropped call</button>}
                <button className="btn secondary" style={touch} onClick={()=>send({type:"attempt",unanswered:true,event:{
                  provider,number:line.number,seconds:0,id:"demo-"+desk.entries.length
                }})}>Simulate unanswered call</button>
                <button className="btn secondary" style={touch} onClick={()=>send({type:"attempt",emergency:true,event:{
                  provider,number:line.number,seconds:30,id:"demo-"+desk.entries.length
                }})}>Simulate emergency</button>
                <button className="btn secondary" style={touch} onClick={()=>send({type:"toggle",number:line.number})}>{line.enabled?"Pause line":"Resume line"}</button>
              </div>
            </section>;
          })}
        </div>
      </section>
      <section className="card stack">
        <h2 id="follow-ups">Call follow-ups</h2>
        <p role="status">{open.length} awaiting review · {reviewed.length} reviewed</p>
        <p className="muted">Emergencies first, then other calls. Oldest first within each group. Only simulated attempts that reach this preview appear here. Acknowledging an emergency keeps it open until you resolve it.</p>
        {open.length ? open.map(task) : <p>No calls awaiting review.</p>}
        {reviewed.length > 0 && <details>
          <summary style={{ minHeight: 44, cursor: "pointer" }}>Reviewed calls ({reviewed.length})</summary>
          {reviewed.map(task)}
        </details>}
      </section>
      <section className="card stack">
        <h2>Sample monthly costs</h2>
        <div role="status" className="stack">
          <div className="spread"><span>Line rentals</span><strong>{money(cost.fixed)}</strong></div>
          <div className="spread"><span>Usage · {cost.minutes} billed min</span><strong>{money(cost.usage)}</strong></div>
          <div className="spread"><strong>Estimated total</strong><strong>{money(cost.total)} CAD</strong></div>
        </div>
        <p className="muted">Illustrative rates only. Each connected call, including a dropped call, rounds up to a full minute. Paused lines retain rental fees. Excludes AI, messaging and taxes.</p>
      </section>
      <section className="card stack">
        <h2>Recent tests</h2>
        <div aria-live="polite">
          {!rows.length && <p>No tests yet. Choose a line above.</p>}
          {rows.slice(0,5).map(row=><div className="spread" key={row.provider+row.id} style={{paddingBlock:8,flexWrap:"wrap",gap:8}}>
            <span>{providers[row.provider]} · {row.outcome}</span>
            <span>{row.id} · {row.minutes} min · {money(row.cents)}</span>
            {row.outcome === "Connected" && updates(row)}
          </div>)}
        </div>
        <p className="muted">Showing the latest five. Totals include all {rows.length} tests in this session.</p>
        <button className="btn secondary" style={touch} onClick={()=>send({type:"reset"})}>Reset simulation</button>
      </section>
    </main>
  );
}
