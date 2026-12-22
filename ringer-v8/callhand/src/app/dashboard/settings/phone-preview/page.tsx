"use client";

import { useReducer } from "react";
import { advance, demoActive, initial, demo, modes, carriers, scenarios, providers, alternate } from "@/lib/phone-rehearsal";

const guidance = {
  other: "Ask your provider which forwarding rules your business line supports and how to restore its original routing.",
  rogers: "Rogers says active voicemail blocks conditional forwarding. Ask about voicemail before choosing missed calls.",
  bell: "Ask Bell about No Answer Transfer for unanswered calls and confirm busy-line support separately. Standard Call Forwarding bypasses the first ring.",
  telus: "Ask TELUS to confirm forwarding eligibility, voicemail behaviour and charges for your mobile plan.",
};
const issues = {
  uncertain: ["Order status unknown. Check the original request before continuing.", "Simulate pending response"],
  pending: ["Waiting for number approval. No number assigned.", "Simulate approval"],
  reconcile: ["The number response was lost. Check the existing assignment before retrying.", "Check simulated assignment"],
  offline: ["The assistant connection failed. Keep the assigned number.", "Retry assistant setup"],
};
const touch = { minHeight: 44, whiteSpace: "normal" } as const;

export default function PhonePreview() {
  const [s, send] = useReducer(advance, initial);
  const { phase } = s;
  const issue = phase === "uncertain" || phase === "pending" || phase === "reconcile" || phase === "offline" ? issues[phase] : null;
  const provider = providers[s.provider];
  const backup = providers[alternate(s.provider)];
  const done = phase === "passed";
  const active = demoActive(s);
  const step = phase === "signup" || phase === "choose" ? 1 : issue || phase === "alternate" || phase === "blocked" ? 2 : phase === "guide" ? 3 : 4;
  const title = phase === "signup" ? "Review demo signup" : ["Choose how calls arrive", "Connect the demo line", "Review the route", "Check the greeting"][step - 1];
  const action = (type: "signup" | "register" | "repair" | "switch" | "start" | "recover" | "change" | "continue" | "test" | "voicemail" | "reset", label: string, secondary = false) =>
    <button type="button" style={touch} className={secondary ? "btn secondary" : "btn"} onClick={() => send({ type })}>{label}</button>;
  return (
    <div className="stack-lg" style={{ maxWidth: 640, overflowWrap: "anywhere" }}>
      <a href="/dashboard/settings#phone">← Phone settings</a>
      <h1>RINGER Connect</h1>
      <p className="alert-box info">Simulation only · {demo.shop}. No purchases, calls or changes to your line. Leave this page to discard the rehearsal.</p>
      <section className="card stack">
        <div role="status" aria-live="polite">
          <span className="muted">{done ? "Simulation complete" : "Step " + step + " of 4"}</span>
          <progress aria-label="Setup progress" style={{ display: "block", width: "100%", accentColor: "var(--brand)" }} value={done ? 4 : step - 1} max={4}/>
          <h2>{done ? "Demo greeting verified" : title}</h2>
          {issue && <p>{provider} · {issue[0]}</p>}
          {phase === "alternate" && <p>{provider} has no local numbers in this example. No order was placed. {backup} is approved in this scenario and can supply a new number.</p>}
          {phase === "blocked" && <p>No provider is eligible in this simulation. Keep your existing line and wait for approval.</p>}
          {phase === "failed" && <p className="alert-box err">The demo call did not reach the expected assistant. Check the destination and voicemail rules before retrying.</p>}
        </div>
        {phase === "signup" ? <>
          <p><strong>{s.profile?.name}</strong><br/>Plumbing · {provider} · {modes[s.mode]}</p>
          <p>This example uses fictional details and simulated terms acceptance. No account will be created.</p>
          {s.profile?.phone ? <>
            <p role="status">Demo contact added · {s.profile.phone}</p>
            {action("register", "Simulate signup and setup")}
          </> : <>
            <p role="status">Add the missing demo contact before requesting a line.</p>
            {action("repair", "Use sample phone number")}
          </>}
        </> : phase === "choose" ? <>
          <label htmlFor="route">Answering preference</label>
          <select id="route" style={touch} value={s.mode} onChange={e => send({ type: "mode", value: e.target.value as keyof typeof modes })}>
            {Object.entries(modes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          {s.mode !== "direct" && <>
            <label htmlFor="carrier">Current phone service</label>
            <select id="carrier" style={touch} value={s.carrier} onChange={e => send({ type: "carrier", value: e.target.value as keyof typeof carriers })}>
              {Object.entries(carriers).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </>}
          {!s.receipt && <>
            <label htmlFor="provider">Simulated RINGER provider</label>
            <select id="provider" style={touch} value={s.provider} onChange={e => send({ type: "provider", value: e.target.value as keyof typeof providers })}>
              {Object.entries(providers).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <label htmlFor="scenario">Simulation scenario</label>
            <select id="scenario" style={touch} value={s.scenario} onChange={e => send({ type: "scenario", value: e.target.value as keyof typeof scenarios })}>
              {Object.entries(scenarios).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </>}
          {!s.receipt && action("signup", "Practise business signup")}
          <div>{action("start", s.receipt ? "Reuse demo line" : "Simulate " + provider + " and Vapi setup")}</div>
        </> : phase === "alternate" ? action("switch", "Simulate setup with " + backup)
          : phase === "blocked" ? <p className="muted">Reset the preview to try another scenario.</p>
          : issue ? action("recover", issue[1]) : <>
          <p><strong>{modes[s.mode]}</strong><br/>{provider} sample line · {s.assistant?.line} · Do not dial</p>
          {phase === "guide" && <>
            {s.mode === "direct" ? <p>Customers would dial the new line directly. Existing calls stay on your old line. Only publish a real number after verifying it.</p> : <>
              <p>Keep your public number and website unchanged. In a live setup, ask your carrier to forward {s.mode === "all" ? "every call immediately, without ringing your phone" : "busy and unanswered calls after your phone rings"} to your assigned RINGER line.</p>
              <p>{guidance[s.carrier]}</p>
              <p className="muted">Confirm fees and how to undo forwarding. Never forward the destination back to the original line.</p>
            </>}
            {action("continue", "Practise the test call")}
          </>}
          {phase === "test" && <>
            <p>{s.mode === "direct" ? "A caller dials the separate line." : s.mode === "all" ? "A caller dials the business and skips the shop phone." : "A caller dials the business. The shop phone rings unanswered."} The expected greeting should identify the correct shop.</p>
            <div className="row">{action("test", "Simulate pickup")}{action("voicemail", "Simulate voicemail", true)}</div>
          </>}
          {phase === "failed" && action("continue", "Retry simulated test")}
          {active && <p role="status"><strong>Demo receptionist active</strong><br/>{s.profile?.name} · {provider} · {modes[s.mode]}</p>}
          {done && <><blockquote>{s.assistant?.greeting}</blockquote><p>A real activation still requires a working line and an independent call from another phone to confirm the greeting and routing.</p></>}
          <div>{action("change", "Change routing", true)}</div>
        </>}
      </section>
      <section className="card stack">
        <h2>Business onboarding</h2>
        <p>Review six demo businesses and practise resolving setup issues.</p>
        <a className="btn secondary" style={touch} href="/dashboard/settings/phone-preview/onboarding">Open onboarding dashboard</a>
      </section>
      <section className="card stack">
        <h2>Try two demo lines</h2>
        <p>Open a separate simulation to test provider outages, pause lines and compare sample costs.</p>
        <a className="btn secondary" style={touch} href="/dashboard/settings/phone-preview/operations">Open line controls</a>
      </section>
      {action("reset", "Reset preview", true)}
    </div>
  );
}
