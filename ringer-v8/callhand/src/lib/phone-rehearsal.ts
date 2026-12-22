// Pure simulation. No credentials, provider clients, customer input or persistence.
// The mock provider receipt survives an interrupted response within this rehearsal.
export const demo = {
  provider: "twilio",
  shop: "Maple Leaf Plumbing (demo)",
  line: "+14165550142",
  greeting: "Thanks for calling Maple Leaf Plumbing. How can I help?",
} as const;

export const providers = { twilio: "Twilio", telnyx: "Telnyx" } as const;
type Provider = keyof typeof providers;
const examples = {
  twilio: demo,
  telnyx: { ...demo, provider: "telnyx", line: "+14165550143" },
} as const;
export function alternate(provider: Provider): Provider {
  return provider === "twilio" ? "telnyx" : "twilio";
}

export const modes = {
  missed: "Busy or unanswered calls",
  all: "Every call, 24/7",
  direct: "Separate public number",
};
export const scenarios = {
  normal: "Successful setup",
  unavailable: "No local inventory, alternate approved",
  blocked: "No eligible provider",
  uncertain: "Order sent, status unknown",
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

// Synthetic signup only. No user input, real consent or account creation.
const sampleBusiness = {
  name: demo.shop, trade: "plumbing", phone: "+14165550100", termsRecorded: true,
};
type Profile = typeof sampleBusiness;
function complete(profile: Profile | undefined) {
  return profile?.name === demo.shop && profile.trade === sampleBusiness.trade &&
    profile.phone === sampleBusiness.phone && profile.termsRecorded === true;
}

type Receipt = { provider: Provider; shop: string; line: string };
type State = {
  provider: Provider;
  mode: keyof typeof modes;
  carrier: keyof typeof carriers;
  scenario: keyof typeof scenarios;
  profile?: Profile;
  phase: "signup" | "choose" | "alternate" | "blocked" | "uncertain" | "pending" | "reconcile" | "offline" | "guide" | "test" | "failed" | "passed";
  requested?: Receipt;
  receipt?: Receipt;
  assistant?: Receipt & { greeting: string };
};
type Action =
  | { type: "provider"; value: Provider }
  | { type: "switch" }
  | { type: "mode"; value: State["mode"] }
  | { type: "carrier"; value: State["carrier"] }
  | { type: "scenario"; value: State["scenario"] }
  | { type: "signup" | "repair" | "register" | "start" | "recover" | "change" | "continue" | "test" | "voicemail" | "reset" };

export const initial: State = { provider: "twilio", mode: "missed", carrier: "other", scenario: "normal", phase: "choose" };

function assignment(provider: Provider): Receipt {
  const {shop, line} = examples[provider];
  return {provider, shop, line};
}

function matches(provider: Provider, r?: Receipt) {
  return r?.provider === provider && r.shop === demo.shop && r.line === examples[provider].line;
}

function connect(s: State): State {
  if ((s.requested && !matches(s.provider, s.requested)) || !matches(s.provider, s.receipt)) return { ...s, assistant: undefined, phase: "reconcile" };
  return { ...s, phase: "guide", assistant: { ...examples[s.provider] } };
}

// Changing the route invalidates pickup until another test passes.
export function demoActive(s: State) {
  return s.phase === "passed" && complete(s.profile) && matches(s.provider, s.requested)
    && matches(s.provider, s.receipt) && matches(s.provider, s.assistant)
    && s.assistant?.greeting === demo.greeting;
}

export function advance(s: State, a: Action): State {
  switch (a.type) {
    case "reset": return initial;
    case "signup":
      if (s.phase !== "choose" || s.profile || s.requested || s.receipt || s.assistant) return s;
      return { ...s, phase: "signup", profile: { ...sampleBusiness, phone: "" } };
    case "repair":
      return s.phase === "signup" && s.profile && !s.profile.phone
        ? { ...s, profile: { ...s.profile, phone: sampleBusiness.phone } } : s;
    case "register":
      if (s.phase !== "signup" || !complete(s.profile) || s.requested || s.receipt || s.assistant) return s;
      return advance({ ...s, phase: "choose" }, { type: "start" });
    case "provider":
      return s.phase === "choose" && !s.receipt && Object.hasOwn(providers, a.value)
        ? { ...s, provider: a.value } : s;
    case "switch": {
      // Only confirmed empty inventory before an order allows an alternate.
      // A timeout, pending approval or existing line must never take this path.
      if (s.phase !== "alternate" || s.scenario !== "unavailable" || s.requested || s.receipt || s.assistant) return s;
      const provider = alternate(s.provider);
      const requested = assignment(provider);
      return connect({ ...s, provider, requested, receipt: { ...requested } });
    }
    case "mode": return s.phase === "choose" ? { ...s, mode: a.value } : s;
    case "carrier": return s.phase === "choose" ? { ...s, carrier: a.value } : s;
    case "scenario": return s.phase === "choose" && !s.receipt ? { ...s, scenario: a.value } : s;
    case "start": {
      if (s.phase !== "choose") return s;
      if (s.receipt) return connect(s);
      if (s.requested) return s;
      if (s.scenario === "unavailable") return { ...s, phase: "alternate" };
      if (s.scenario === "blocked") return { ...s, phase: "blocked" };
      const requested = assignment(s.provider);
      if (s.scenario === "uncertain" || s.scenario === "pending")
        return { ...s, requested, phase: s.scenario };
      const assigned = { ...s, requested, receipt: { ...requested } };
      if (s.scenario === "lost") return { ...assigned, phase: "reconcile" };
      if (s.scenario === "offline") return { ...assigned, phase: "offline" };
      return connect(assigned);
    }
    case "recover":
      // Simulate a status read against the original request. Acknowledgement
      // alone cannot supply an assigned number or unlock assistant setup.
      if (s.phase === "uncertain" || s.phase === "pending") {
        if (s.receipt || !s.requested || !matches(s.provider, s.requested)) return s;
        if (s.phase === "uncertain") return { ...s, phase: "pending" };
        return connect({ ...s, receipt: { ...s.requested } });
      }
      if (s.phase === "reconcile" || s.phase === "offline") return connect(s);
      return s;
    case "change":
      return s.assistant ? { ...s, phase: "choose" } : s;
    case "continue":
      return s.phase === "guide" || s.phase === "failed" ? { ...s, phase: "test" } : s;
    case "test":
    case "voicemail":
      if (s.phase !== "test") return s;
      return { ...s, phase: a.type === "test" && matches(s.provider, s.receipt) && matches(s.provider, s.assistant)
        && s.assistant?.greeting === demo.greeting ? "passed" : "failed" };
  }
}
