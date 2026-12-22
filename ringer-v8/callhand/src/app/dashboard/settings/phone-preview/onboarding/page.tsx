"use client";

import { useReducer } from "react";
import { includesRow, rankedRows, labels, newBoard, updateBoard } from "@/lib/onboarding-preview";
import { providers } from "@/lib/phone-rehearsal";

const filters = { all: "All", stalled: "Stalled", ...labels };
const touch = { minHeight: 44, whiteSpace: "normal" } as const;

export default function OnboardingPreview() {
  const [board, send] = useReducer(updateBoard, newBoard());
  const rows = rankedRows(board);
  const visible = rows.filter(row => includesRow(board.filter, row));
  return (
    <div className="stack-lg" style={{ maxWidth: 860, overflowWrap: "anywhere" }}>
      <a href="/dashboard/settings/phone-preview">← RINGER Connect</a>
      <h1>Business onboarding</h1>
      <p className="alert-box info">Simulation only · Each fictional business runs a separate setup example. Changes disappear when you leave.</p>
      <section className="card stack">
        <h2>Setup delays</h2>
        <p>In this demo, issues stall after 4 hours without progress. Approval and activation stall after 24 hours. Stalled issues appear first.</p>
        <div><button className="btn secondary" type="button" style={touch} onClick={() => send({ type: "hour" })}>Advance 1 hour</button></div>
        <span role="status">Demo hour {board.hour} · {rows.filter(row => row.stalled).length} stalled</span>
      </section>
      <div role="group" aria-label="Filter by setup status" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {(Object.keys(filters) as Array<keyof typeof filters>).map(key =>
          <button key={key} type="button" style={touch} aria-pressed={board.filter === key}
            className={board.filter === key ? "btn" : "btn secondary"}
            onClick={() => send({ type: "filter", value: key })}>
            {filters[key]} · {rows.filter(row => includesRow(key, row)).length}
          </button>)}
      </div>
      <p role="status">{visible.length ? filters[board.filter] + " · " + visible.length + " of " + rows.length + " businesses" : "No businesses in this view. Select All to see every example."}</p>
      <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))" }}>
        {visible.map(({ shop, status, hours, stalled, note, button }) =>
          <article className="card stack" key={shop.name} style={{ minWidth: 0 }}>
            <span className="muted">{providers[shop.setup.provider]} · {labels[status]}</span>
            <h2>{shop.name}</h2>
            {status !== "ready" && <p>{stalled && <strong>Stalled · </strong>}{hours} h at this step</p>}
            <p>{note}</p>
            {button && <div><button type="button" className="btn secondary" style={touch}
              aria-label={button + " for " + shop.name} onClick={() => send({ type: "next", shop })}>{button}</button></div>}
          </article>)}
      </div>
      <div><button type="button" className="btn secondary" style={touch} onClick={() => send({ type: "reset" })}>Reset examples</button></div>
    </div>
  );
}
