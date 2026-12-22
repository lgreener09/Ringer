import { assess, type Assignment, type Finding } from "./carrier-check";
import { demo, providers } from "./phone-rehearsal";

// Offline, single-month training data. No live numbers, clocks or carrier APIs.
type Provider = keyof typeof providers;
type Line = { number: string; provider: Provider; shop: string; assistant: string; enabled: boolean; assignment: Finding };
type Probe = { minute: number; up: boolean };
type Attempt = { id: string; number: string; provider: Provider; seconds: number };
type Entry = Attempt & { interruptedAt?: number; escalatedAt?: number; shop: string; minute: number; outcome: string; reviewed: boolean; emergency: boolean; acknowledgedAt: number | null; minutes: number; cents: number };
export type Desk = {
  shop: string;
  minute: number;
  lines: Line[];
  probes: Partial<Record<Provider, Probe>>;
  outages: Partial<Record<Provider, { since: number }>>;
  entries: Entry[];
};

// Deliberately illustrative CAD cents, independent of published provider prices.
export const sampleRates = {
  twilio: { line: 200, minute: 3 },
  telnyx: { line: 250, minute: 2 },
} as const;

export function newDesk(): Desk {
  return {
    shop: demo.shop, minute: 0, entries: [], outages: {},
    lines: [
      { number: demo.line, provider: "twilio", shop: demo.shop, assistant: demo.shop, enabled: true, assignment: "Matched" },
      { number: "+14165550143", provider: "telnyx", shop: demo.shop, assistant: demo.shop, enabled: true, assignment: "Matched" },
    ],
    probes: { twilio: {minute: 0, up: true}, telnyx: {minute: 0, up: true} },
  };
}

export function health(s: Desk, provider: Provider) {
  const p = s.probes[provider];
  if (!Number.isSafeInteger(s.minute) || !p || !Number.isSafeInteger(p.minute) || p.minute < 0 || p.minute > s.minute ||
      s.minute - p.minute >= 5 || typeof p.up !== "boolean") return "Unknown";
  if (!p.up) return "Unavailable";
  return s.outages[provider] ? "Recovering" : "Healthy";
}

export function directory(s: Desk) {
  return s.lines.filter(line => line.shop === s.shop);
}

// Resolve only the incoming destination. A different carrier's number cannot
// receive this call merely because it is healthy.
export function route(s: Desk, event: Pick<Attempt, "number" | "provider">) {
  const matches = s.lines.filter(line => line.number === event.number);
  const line = matches[0];
  if (matches.length !== 1 || !s.shop || line.shop !== s.shop || line.assistant !== s.shop ||
      line.provider !== event.provider || !Object.hasOwn(providers, event.provider)) return "Unverified route";
  if (!line.enabled) return "Paused";
  if (line.assignment !== "Matched") return "Verify assignment";
  const status = health(s, line.provider);
  if (status === "Recovering") return "Recovery pending";
  if (status === "Unknown") return "Check required";
  return status === "Healthy" ? "Connected" : "Provider unavailable";
}

export function history(s: Desk) {
  return s.entries.filter(entry => entry.shop === s.shop);
}

// History is newest first. Keep every outstanding attempt visible even after
// it leaves Recent tests. No automatic retry or customer contact.
export function followUps(s: Desk, reviewed = false) {
  return history(s).filter(row => row.outcome !== "Connected" && row.reviewed === reviewed)
    .reverse().sort((a,b) => Number(b.emergency) - Number(a.emergency));
}

// Illustrative elapsed time only. Acknowledgement never closes a task or
// restarts its clock. No notifications or external escalation.
export const overdueMinutes = 5;
export function overdue(s: Desk, row: Entry) {
  return row.shop === s.shop && row.emergency && !row.reviewed &&
    s.minute - row.minute >= overdueMinutes;
}

export function handoff(s: Desk) {
  const open = followUps(s);
  const urgent = open.filter(row => row.emergency);
  return {
    routine: open.length - urgent.length,
    urgent: urgent.length,
    unacknowledged: urgent.filter(row => row.acknowledgedAt === null).length,
    overdue: urgent.filter(row => overdue(s,row)).length,
    oldestUrgentMinutes: urgent.length ? s.minute - urgent[0].minute : null,
  };
}

export function totals(s: Desk) {
  const rows = history(s);
  const fixed = directory(s).reduce((sum, line) => sum + sampleRates[line.provider].line, 0);
  const usage = rows.reduce((sum, e) => sum + e.cents, 0);
  const minutes = rows.reduce((sum, e) => sum + e.minutes, 0);
  return { fixed, usage, minutes, total: fixed + usage };
}

// Exercise carrier response parsing with fixed examples. A fresh assignment
// check never changes a paused line, a provider health result or a destination.
type Scenario = "match" | "delay" | "mismatch";
function sampleCheck(line: Line, scenario: Scenario): Finding {
  const number = scenario === "mismatch" ? "+14165550199" : line.number;
  const binding = { shop: line.shop, number: line.number };
  if (line.provider === "twilio") {
    const ref: Assignment = { ...binding, provider: "twilio", account: "AC"+"a".repeat(32), sid: "PN"+"b".repeat(32) };
    return scenario === "delay" ? "Lookup unavailable" : assess(ref,{
      account_sid: ref.account, sid: ref.sid, phone_number: number, status: "in-use", capabilities: { voice: true },
    });
  }
  const ref: Assignment = { ...binding, provider: "telnyx", order: "00000000-0000-4000-8000-000000000001",
    reference: "fixture-001", connection: "12345" };
  return assess(ref,{ data: {
    id: ref.order, record_type: "number_order", customer_reference: ref.reference, connection_id: ref.connection,
    phone_numbers_count: 1, requirements_met: true, status: scenario === "delay" ? "pending" : "success",
    phone_numbers: [{ phone_number: number, status: "success", requirements_met: true }],
  }});
}

type Action =
  | {type: "verify"; number: string; scenario: Scenario}
  | {type: "probe"; provider: Provider; up: boolean}
  | {type: "advance" | "minute"}
  | {type: "toggle"; number: string}
  | {type: "attempt"; event: Attempt; interrupted?: boolean; emergency?: boolean; unanswered?: boolean; snapshot?: Entry}
  | {type: "flag" | "acknowledge" | "resolve"; row: Entry}
  | {type: "review"; row: Entry; reviewed: boolean}
  | {type: "reset"};

export function operate(s: Desk, a: Action): Desk {
  switch (a.type) {
    case "reset": return newDesk();
    case "minute": return { ...s, minute: s.minute + 1 };
    case "advance": return { ...s, minute: s.minute + 5 };
    case "probe": {
      const { provider, up } = a;
      if (!Object.hasOwn(providers, provider) || typeof up !== "boolean") return s;
      const outages = { ...s.outages };
      const previous = s.probes[provider];
      // Keep an outage open across expired probes. Only two distinct, fresh
      // successes can close it. A duplicate click cannot count as confirmation.
      if (!up) {
        outages[provider] ??= { since: s.minute };
      } else if (previous && health(s, provider) === "Recovering" && previous.minute < s.minute) {
        delete outages[provider];
      }
      return { ...s, outages, probes: { ...s.probes, [provider]: {minute: s.minute, up} } };
    }
    case "verify":
      if (s.lines.filter(l => l.number === a.number).length !== 1) return s;
      return { ...s, lines: s.lines.map(l => l.shop === s.shop && l.number === a.number
        ? { ...l, assignment: sampleCheck(l,a.scenario) } : l) };
    case "toggle":
      if (s.lines.filter(l => l.number === a.number).length !== 1) return s;
      return { ...s, lines: s.lines.map(l => l.shop === s.shop && l.number === a.number
        ? { ...l, enabled: !l.enabled } : l) };
    case "flag":
    case "acknowledge":
    case "resolve":
    case "review": {
      // Use the displayed entry snapshot so stale clicks cannot change a new
      // attempt after reset, even if the demo reuses the same identifier.
      const row = a.row;
      if (!s.entries.includes(row) || row.shop !== s.shop || row.outcome === "Connected") return s;
      let updated: Entry;
      if (a.type === "flag") {
        if (row.reviewed || row.emergency) return s;
        updated = { ...row, emergency: true, escalatedAt: s.minute };
      } else if (a.type === "acknowledge") {
        if (row.reviewed || !row.emergency || row.acknowledgedAt !== null) return s;
        updated = { ...row, acknowledgedAt: s.minute };
      } else if (a.type === "resolve") {
        if (row.reviewed || !row.emergency || row.acknowledgedAt === null) return s;
        updated = { ...row, reviewed: true };
      } else {
        if (a.type !== "review" || typeof a.reviewed !== "boolean" || row.reviewed === a.reviewed ||
            (row.emergency && a.reviewed)) return s;
        updated = { ...row, reviewed: a.reviewed, acknowledgedAt: null };
      }
      return { ...s, entries: s.entries.map(item => item === row ? updated : item) };
    }
    case "attempt": {
      const e = a.event;
      const id = typeof e.id === "string" ? e.id.trim() : "";
      const unanswered = a.unanswered === true;
      if (!id || !Number.isSafeInteger(e.seconds) || e.seconds > 3600 ||
          (unanswered ? e.seconds !== 0 || a.interrupted === true : e.seconds <= 0)) return s;
      const result = route(s,e);
      if (result === "Unverified route") return s;
      const prior = s.entries.find(row => row.shop === s.shop && row.provider === e.provider && row.id === id);
      if (a.snapshot && a.snapshot !== prior) return s;
      if (prior) {
        // Enrich only the original destination. Never replay usage, reset the
        // call clock, downgrade urgency, or reopen a resolved emergency on retry.
        if (prior.number !== e.number) return s;
        const escalate = a.emergency === true && !prior.emergency;
        const dropped = a.interrupted === true &&
          (prior.outcome === "Connected" || prior.outcome === "Emergency follow-up");
        if (!escalate && !dropped) return s;
        const updated: Entry = {
          ...prior,
          ...(escalate ? { emergency: true, reviewed: false, acknowledgedAt: null, escalatedAt: s.minute } : {}),
          ...(dropped ? { interruptedAt: s.minute } : {}),
          outcome: dropped ? "Interrupted" : prior.outcome === "Connected" ? "Emergency follow-up" : prior.outcome,
        };
        return { ...s, entries: s.entries.map(row => row === prior ? updated : row) };
      }
      const outcome = result !== "Connected" ? result : unanswered ? "Unanswered" :
        a.interrupted === true ? "Interrupted" : a.emergency === true ? "Emergency follow-up" : result;
      const minutes = result === "Connected" ? Math.ceil(e.seconds / 60) : 0;
      const entry: Entry = { id, seconds: e.seconds, provider: e.provider, number: e.number,
        emergency: a.emergency === true, acknowledgedAt: null, shop: s.shop, minute: s.minute, outcome, reviewed: false, minutes, cents: minutes * sampleRates[e.provider].minute };
      return { ...s, entries: [entry, ...s.entries] };
    }
  }
}
