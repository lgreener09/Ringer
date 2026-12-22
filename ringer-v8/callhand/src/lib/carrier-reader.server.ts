import "server-only";
import { Buffer } from "node:buffer";
import { makeChecker, type Assignment } from "./carrier-check";

type Access =
  | { provider: "twilio"; shop: string; account: string; keySid: string; secret: string }
  | { provider: "telnyx"; shop: string; connection: string; token: string };

function printable(value: unknown): value is string {
  return typeof value === "string" && /^[!-~]+$/.test(value);
}

// Supply an authorized server-side assignment and its scoped credentials.
// No default transport, environment lookup, provisioning or routing actions.
export function makeCarrierLookup(
  assignment: Assignment,
  access: Access,
  isCurrent: (ref: Readonly<Assignment>) => boolean,
  transport: typeof fetch,
  timeoutMs = 5000,
) {
  const ref = Object.freeze({ ...assignment });
  const auth = Object.freeze({ ...access });
  async function read(signal: AbortSignal) {
    if (signal.aborted || auth.shop !== ref.shop || isCurrent(ref) !== true) throw new Error("Unavailable");
    let url: string;
    let authorization: string;
    if (ref.provider === "twilio" && auth.provider === "twilio" && auth.account === ref.account &&
        /^SK[a-f0-9]{32}$/i.test(auth.keySid) && printable(auth.secret)) {
      url = "https://api.twilio.com/2010-04-01/Accounts/" + ref.account + "/IncomingPhoneNumbers/" + ref.sid + ".json";
      authorization = "Basic " + Buffer.from(auth.keySid + ":" + auth.secret).toString("base64");
    } else if (ref.provider === "telnyx" && auth.provider === "telnyx" &&
               auth.connection === ref.connection && printable(auth.token)) {
      url = "https://api.telnyx.com/v2/number_orders/" + ref.order;
      authorization = "Bearer " + auth.token;
    } else {
      throw new Error("Unavailable");
    }

    const response = await transport(url, {
      method: "GET", redirect: "error", cache: "no-store", credentials: "omit", signal,
      headers: { Accept: "application/json", Authorization: authorization },
    });
    if (response.status !== 200 || response.redirected) {
      await response.body?.cancel();
      throw new Error("Unavailable");
    }
    return response.json();
  }

  const check = makeChecker({
    isCurrent,
    readNumber: (_shop, _account, _sid, signal) => read(signal),
    readOrder: (_shop, _order, signal) => read(signal),
  }, timeoutMs);
  return () => check(ref);
}
