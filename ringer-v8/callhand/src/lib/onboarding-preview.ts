import { advance, demoActive, initial } from "./phone-rehearsal";

type Setup = typeof initial;
type Shop = { name: string; since: number; setup: Setup };
export const labels = {
  issue: "Needs attention", pending: "Pending approval",
  waiting: "Awaiting activation", ready: "Ready",
};
type Status = keyof typeof labels;
type Filter = Status | "all" | "stalled";
type Step = "repair" | "register" | "recover" | "continue" | "test" | "switch";
type Summary = { status: Status; note: string; step?: Step; button?: string };

// Each row is an independent run of the single-shop simulator. Display aliases
// identify scenarios, never carrier accounts or shared number inventory.
export function newBoard() {
  function sample(age: number, name: string, provider: Setup["provider"], scenario: Setup["scenario"], end?: "signup" | "passed" | "failed"): Shop {
    let setup = advance({ ...initial, provider, scenario }, { type: "signup" });
    if (end !== "signup") {
      setup = advance(advance(setup, { type: "repair" }), { type: "register" });
      if (end) setup = advance(advance(setup, { type: "continue" }), { type: end === "passed" ? "test" : "voicemail" });
    }
    return { name, setup, since: -age };
  }
  return { hour: 0, filter: "all" as Filter, shops: [
    sample(5, "Cedar Pipeworks", "twilio", "normal", "failed"),
    sample(2, "Portside Plumbing", "telnyx", "uncertain"),
    sample(1, "Birch Drain Service", "twilio", "normal", "signup"),
    sample(23, "Northline Plumbing", "telnyx", "pending"),
    sample(26, "Parkside Mechanical", "twilio", "normal"),
    sample(48, "Blue Spruce Plumbing", "telnyx", "normal", "passed"),
  ] };
}

export function describe(s: Setup): Summary {
  if (demoActive(s)) return { status: "ready", note: "Demo pickup verified. Live service is off." };
  switch (s.phase) {
    case "signup": return s.profile?.phone
      ? { status: "waiting", note: "Sample details complete.", step: "register", button: "Run demo setup" }
      : { status: "issue", note: "Business phone missing.", step: "repair", button: "Add sample contact" };
    case "uncertain": case "reconcile":
      return { status: "issue", note: "Order reply missing. Keep the original request.", step: "recover", button: "Check demo order" };
    case "pending": return { status: "pending", note: "Waiting for carrier approval.", step: "recover", button: "Simulate approval" };
    case "offline": return { status: "issue", note: "Assistant disconnected.", step: "recover", button: "Retry demo setup" };
    case "alternate": return { status: "issue", note: "No local inventory.", step: "switch", button: "Use demo alternative" };
    case "blocked": return { status: "issue", note: "No eligible provider. Wait for approval." };
    case "failed": return { status: "issue", note: "Test reached voicemail.", step: "continue", button: "Retry demo test" };
    case "guide": return { status: "waiting", note: "Demo line assigned. Check the route.", step: "continue", button: "Test demo route" };
    case "test": return { status: "waiting", note: "Verify the receptionist greeting.", step: "test", button: "Simulate pickup" };
    default: return { status: "issue", note: "Setup evidence incomplete. Review before activation." };
  }
}

type Board = ReturnType<typeof newBoard>;
// Elapsed hours on the preview clock. These are sample thresholds only.
export function inspectShop(board: Board, shop: Shop) {
  const summary = describe(shop.setup);
  const hours = Math.max(0, board.hour - shop.since);
  const limit = summary.status === "issue" ? 4 : 24;
  const stalled = summary.status !== "ready" && hours >= limit;
  const priority = summary.status === "ready" ? 4 :
    (stalled ? 0 : 2) + (summary.status === "issue" ? 0 : 1);
  return { shop, ...summary, hours, stalled, priority };
}

type Row = ReturnType<typeof inspectShop>;
export function includesRow(filter: Filter, row: Row) {
  return filter === "all" || filter === row.status || (filter === "stalled" && row.stalled);
}

export function rankedRows(board: Board) {
  return board.shops.map(shop => inspectShop(board, shop))
    .sort((a,b) => a.priority - b.priority || b.hours - a.hours);
}

type Event = { type: "hour" } | { type: "filter"; value: Filter } | { type: "reset" } |
  { type: "next"; shop: Shop };

export function updateBoard(board: Board, event: Event): Board {
  if (event.type === "hour") return { ...board, hour: board.hour + 1 };
  if (event.type === "reset") return newBoard();
  if (event.type === "filter") return { ...board, filter: event.value };
  // Only advance the exact snapshot displayed, even after double taps or reset.
  if (!board.shops.includes(event.shop)) return board;
  const row = inspectShop(board, event.shop);
  if (!row.step || !includesRow(board.filter, row)) return board;
  const setup = advance(event.shop.setup, { type: row.step });
  if (setup === event.shop.setup) return board;
  return { ...board, shops: board.shops.map(shop => shop === event.shop ? { ...shop, setup, since: board.hour } : shop) };
}
