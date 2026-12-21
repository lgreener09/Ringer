// Read-only carrier boundary. A matched assignment still needs separate voice
// routing and end-to-end verification. Never infer permission to order from a read.
type Binding = { shop: string; number: string };
export type Assignment = Binding & (
  | { provider: "twilio"; account: string; sid: string }
  | { provider: "telnyx"; order: string; reference: string; connection: string }
);

export type Finding = "Matched" | "Pending" | "Review required" | "Lookup unavailable";
export interface CarrierReader {
  // A future server-side implementation must bind the authenticated account
  // to the shop. The preview supplies fixtures only.
  isCurrent(ref: Readonly<Assignment>): boolean;
  readNumber(shop: string, account: string, sid: string, signal: AbortSignal): Promise<unknown>;
  readOrder(shop: string, order: string, signal: AbortSignal): Promise<unknown>;
}

function record(value: unknown): value is Record<string,unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function valid(ref: Assignment) {
  if (!ref.shop.trim() || !/^\+1[2-9]\d{2}[2-9]\d{6}$/.test(ref.number)) return false;
  if (ref.provider === "twilio") return /^AC[a-f0-9]{32}$/i.test(ref.account) && /^PN[a-f0-9]{32}$/i.test(ref.sid);
  return ref.provider === "telnyx" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(ref.order)
    && !!ref.reference.trim() && /^\d+$/.test(ref.connection);
}

// Interpret raw REST responses, not SDK objects. Do not persist response bodies.
export function assess(ref: Assignment, raw: unknown): Finding {
  if (!valid(ref) || !record(raw)) return "Review required";
  if (ref.provider === "twilio") {
    if (raw.account_sid !== ref.account || raw.sid !== ref.sid || raw.phone_number !== ref.number ||
        !record(raw.capabilities) || raw.capabilities.voice !== true) return "Review required";
    return raw.status === "in-use" ? "Matched" : "Review required";
  }
  const order = raw.data;
  if (!record(order) || order.record_type !== "number_order" || order.id !== ref.order ||
      order.customer_reference !== ref.reference || order.connection_id !== ref.connection ||
      order.phone_numbers_count !== 1 || !Array.isArray(order.phone_numbers) ||
      order.phone_numbers.length !== 1) return "Review required";
  const item = order.phone_numbers[0];
  if (!record(item) || item.phone_number !== ref.number ||
      order.requirements_met !== true || item.requirements_met !== true) return "Review required";
  if (order.status === "pending" && (item.status === "pending" || item.status === "success")) return "Pending";
  return order.status === "success" && item.status === "success" ? "Matched" : "Review required";
}

// Read once. A timeout or provider failure cannot trigger a write or fallback.
// Only a current binding should consume a result after an asynchronous read.
export function makeChecker(reader: CarrierReader, timeoutMs = 5000) {
  const active = new Map<string,Promise<Finding>>();
  return function check(input: Assignment): Promise<Finding> {
    const ref = Object.freeze({ ...input });
    if (!valid(ref)) return Promise.resolve("Review required");
    try {
      if (reader.isCurrent(ref) !== true) return Promise.resolve("Review required");
    } catch {
      return Promise.resolve("Lookup unavailable");
    }
    const key = JSON.stringify([ref.shop, ref.provider, ref.number, ref.provider === "twilio"
      ? [ref.account,ref.sid] : [ref.order,ref.reference,ref.connection]]);
    const existing = active.get(key);
    if (existing) return existing;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const deadline = new Promise<Finding>(resolve=>{
      timer = setTimeout(()=>{ resolve("Lookup unavailable"); controller.abort(); },timeoutMs);
    });
    const lookup = Promise.resolve().then(()=>ref.provider === "twilio"
      ? reader.readNumber(ref.shop,ref.account,ref.sid,controller.signal)
      : reader.readOrder(ref.shop,ref.order,controller.signal)
    ).then((raw): Finding => reader.isCurrent(ref) === true ? assess(ref,raw) : "Review required").catch((): Finding=>"Lookup unavailable");
    const result = Promise.race([lookup,deadline]).finally(()=>{
      clearTimeout(timer);
      active.delete(key);
    });
    active.set(key,result);
    return result;
  };
}
