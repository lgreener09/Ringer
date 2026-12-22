"use client";

import { useState } from "react";

type Recipient = { id: string; name: string; phone: string; active: boolean };

function smsNumber(phone: string) {
  const digits = phone.replace(/[ ().-]/g, "").replace(/^\+?1(?=\d{10}$)/, "");
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(digits) ? "+1" + digits : "";
}

export function CrewMessage({ recipients, assigned, canText, message }: {
  recipients: Recipient[]; assigned: string; canText: boolean; message: string;
}) {
  const [selected, setSelected] = useState(assigned);
  const [feedback, setFeedback] = useState("");
  const worker = recipients.find(w => w.id === selected && w.active);
  const number = worker ? smsNumber(worker.phone) : "";
  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      setFeedback("Copied. Paste the details into your messaging app and review before sending.");
    } catch {
      setFeedback("Select and copy the text in the preview manually.");
    }
  }
  return <>
    <div>
      <label htmlFor="worker">Assigned to</label>
      <select id="worker" name="worker_id" value={selected} onChange={e => {
        setSelected(e.target.value);
        setFeedback("");
      }}>
        <option value="">Unassigned</option>
        {recipients.map(w => <option key={w.id} value={w.id} disabled={!w.active}>
          {w.name} · {w.phone}{!w.active && " (paused)"}
        </option>)}
      </select>
    </div>
    {canText ? <label className="row">
      <input key={selected} type="checkbox" name="notify" disabled={!worker || selected === assigned} /> Text job details when assigning a new crew member
    </label> : <small>Automatic texting is off here. You can still send the details from your own number.</small>}
    <button className="btn secondary" type="submit" disabled={selected === assigned}>Save assignment</button>
    <details open={!canText}>
      <summary style={{ cursor: "pointer" }}>Preview job text</summary>
      <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", userSelect: "text" }}>{message}</p>
    </details>
    <div className="row">
      <button type="button" className="btn secondary sm" onClick={copy}>Copy job text</button>
      {worker && number && selected === assigned && (
        <a className="btn sm" href={`sms:${number}`}>Open Messages</a>
      )}
    </div>
    <small>{selected !== assigned ? "Save the new assignment before opening Messages." :
      !worker ? "Assign an active crew member to open Messages." :
      !number ? "Check the crew member’s mobile number before texting." :
      `Copy the text, open Messages for ${worker.name} (${worker.phone}), then paste and send from your own number.`}</small>
    <small role="status">{feedback}</small>
  </>;
}
