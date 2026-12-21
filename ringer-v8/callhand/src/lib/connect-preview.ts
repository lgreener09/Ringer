import { demo, providers } from "./phone-rehearsal";

// Offline, single-month training data. No live numbers, clocks or carrier APIs.
type Provider = keyof typeof providers;
type Line = { number: string; provider: Provider; shop: string; assistant: string; enabled: boolean };
type Probe = { minute: number; up: boolean };
type Attempt = { id: string; number: string; provider: Provider; seconds: number };
type Entry = Attempt & { shop: string; minute: number; outcome: string; minutes: number; cents: number };
export type Desk = {
  shop: string;
  minute: number;
  lines: Line[];
  probes: Partial<Record<Provider, Probe>>;
  entries: Entry[];
};

// Deliberately illustrative CAD cents, independent of published provider prices.
export const sampleRates = {
  twilio: { line: 200, minute: 3 },
  telnyx: { line: 250, minute: 2 },
} as const;

export function newDesk(): Desk {
  return {
    shop: demo.shop, minute: 0, entries: [],
    lines: [
      { number: demo.line, provider: "twilio", shop: demo.shop, assistant: demo.shop, enabled: true },
      { number: "+14165550143", provider: "telnyx", shop: demo.shop, assistant: demo.shop, enabled: true },
    ],
    probes: { twilio: {minute: 0, up: true}, telnyx: {minute: 0, up: true} },
  };
}

export function health(s: Desk, provider: Provider) {
  const p = s.probes[provider];
  if (!p || !Number.isSafeInteger(p.minute) || p.minute < 0 || p.minute > s.minute ||
      s.minute - p.minute >= 5 || typeof p.up !== "boolean") return "Unknown";
  return p.up ? "Healthy" : "Unavailable";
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
  const status = health(s, line.provider);
  if (status === "Unknown") return "Check required";
  return status === "Healthy" ? "Connected" : "Provider unavailable";
}

export function history(s: Desk) {
  return s.entries.filter(entry => entry.shop === s.shop);
}

export function totals(s: Desk) {
  const rows = history(s);
  const fixed = directory(s).reduce((sum, line) => sum + sampleRates[line.provider].line, 0);
  const usage = rows.reduce((sum, e) => sum + e.cents, 0);
  const minutes = rows.reduce((sum, e) => sum + e.minutes, 0);
  return { fixed, usage, minutes, total: fixed + usage };
}

type Action =
  | {type: "probe"; provider: Provider; up: boolean}
  | {type: "advance"}
  | {type: "toggle"; number: string}
  | {type: "attempt"; event: Attempt}
  | {type: "reset"};

export function operate(s: Desk, a: Action): Desk {
  switch (a.type) {
    case "reset": return newDesk();
    case "advance": return { ...s, minute: s.minute + 5 };
    case "probe":
      if (!Object.hasOwn(providers, a.provider)) return s;
      return { ...s, probes: { ...s.probes, [a.provider]: {minute: s.minute, up: a.up} } };
    case "toggle":
      if (s.lines.filter(l => l.number === a.number).length !== 1) return s;
      return { ...s, lines: s.lines.map(l => l.shop === s.shop && l.number === a.number
        ? { ...l, enabled: !l.enabled } : l) };
    case "attempt": {
      const e = a.event;
      if (!e.id.trim() || !Number.isSafeInteger(e.seconds) || e.seconds <= 0 || e.seconds > 3600 ||
          s.entries.some(row => row.shop === s.shop && row.provider === e.provider && row.id === e.id)) return s;
      const outcome = route(s,e);
      if (outcome === "Unverified route") return s;
      const minutes = outcome === "Connected" ? Math.ceil(e.seconds / 60) : 0;
      const entry = { ...e, shop: s.shop, minute: s.minute, outcome, minutes, cents: minutes * sampleRates[e.provider].minute };
      return { ...s, entries: [entry, ...s.entries] };
    }
  }
}
