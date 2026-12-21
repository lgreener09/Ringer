// Pure simulation. No credentials, provider clients, customer input or persistence.
// The mock provider receipt survives an interrupted response within this rehearsal.
export const demo = {
  shop: "Maple Leaf Plumbing (demo)",
  line: "+14165550142",
  greeting: "Thanks for calling Maple Leaf Plumbing. How can I help?",
} as const;

export const modes = {
  missed: "Busy or unanswered calls",
  all: "Every call, 24/7",
  direct: "Separate public number",
};
export const scenarios = {
  normal: "Successful setup",
  pending: "Number approval pending",
  lost: "Number assigned, response lost",
  offline: "Assistant connection interrupted",
};
export const carriers = {
  other: "Landline, VoIP or other provider",
  rogers: "Rogers mobile",
  bell: "Bell Mobility",
  telus: "TELUS mobile",
};

type Receipt = { shop: string; line: string };
type State = {
  mode: keyof typeof modes;
  carrier: keyof typeof carriers;
  scenario: keyof typeof scenarios;
  phase: "choose" | "pending" | "reconcile" | "offline" | "guide" | "test" | "failed" | "passed";
  receipt?: Receipt;
  assistant?: Receipt & { greeting: string };
};
type Action =
  | { type: "mode"; value: State["mode"] }
  | { type: "carrier"; value: State["carrier"] }
  | { type: "scenario"; value: State["scenario"] }
  | { type: "start" | "recover" | "change" | "continue" | "test" | "voicemail" | "reset" };

export const initial: State = { mode: "missed", carrier: "other", scenario: "normal", phase: "choose" };

function matches(r?: Receipt) {
  return r?.shop === demo.shop && r.line === demo.line;
}

function connect(s: State): State {
  if (!matches(s.receipt)) return { ...s, phase: "reconcile" };
  return { ...s, phase: "guide", assistant: { ...demo } };
}

export function advance(s: State, a: Action): State {
  switch (a.type) {
    case "reset": return initial;
    case "mode": return s.phase === "choose" ? { ...s, mode: a.value } : s;
    case "carrier": return s.phase === "choose" ? { ...s, carrier: a.value } : s;
    case "scenario": return s.phase === "choose" && !s.receipt ? { ...s, scenario: a.value } : s;
    case "start": {
      if (s.phase !== "choose") return s;
      if (s.receipt) return connect(s);
      if (s.scenario === "pending") return { ...s, phase: "pending" };
      const assigned = { ...s, receipt: { shop: demo.shop, line: demo.line } };
      if (s.scenario === "lost") return { ...assigned, phase: "reconcile" };
      if (s.scenario === "offline") return { ...assigned, phase: "offline" };
      return connect(assigned);
    }
    case "recover":
      if (s.phase === "pending") return connect({ ...s, receipt: { shop: demo.shop, line: demo.line } });
      if (s.phase === "reconcile" || s.phase === "offline") return connect(s);
      return s;
    case "change":
      return s.assistant ? { ...s, phase: "choose" } : s;
    case "continue":
      return s.phase === "guide" || s.phase === "failed" ? { ...s, phase: "test" } : s;
    case "test":
    case "voicemail":
      if (s.phase !== "test") return s;
      return { ...s, phase: a.type === "test" && matches(s.receipt) && matches(s.assistant)
        && s.assistant?.greeting === demo.greeting ? "passed" : "failed" };
  }
}
