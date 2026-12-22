const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

// Load the server module in isolation. Only the fake transport can be used.
function load(name, imports) {
  const src = fs.readFileSync(path.join(__dirname, "../src/lib", name + ".ts"), "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const out = {};
  Function("exports", "require", "fetch", outputText)(out, id => {
    assert.ok(Object.hasOwn(imports, id));
    return imports[id];
  }, undefined);
  return out;
}
const { makeCarrierLookup } = load("carrier-reader.server", {
  "server-only": {}, "node:buffer": { Buffer }, "./carrier-check": load("carrier-check", {}),
});
const shop = "fixture-a", number = "+14165550123";
const account = "AC" + "1".repeat(32), sid = "PN" + "2".repeat(32);
const tw = { provider: "twilio", shop, number, account, sid };
const key = { provider: "twilio", shop, account, keySid: "SK" + "3".repeat(32), secret: "fixture" };
const order = "12345678-1234-1234-1234-123456789abc";
const tel = { provider: "telnyx", shop, number, order, connection: "123", reference: "fake" };
const token = { provider: "telnyx", shop, connection: "123", token: "fixture" };
const current = () => true;
const match = () => Response.json({ account_sid: account, sid, phone_number: number,
  capabilities: { voice: true }, status: "in-use" });

test("Twilio lookup shares a single scoped GET and snapshots its inputs", async () => {
  const ref = {...tw}, auth = {...key}, requests = [];
  const check = makeCarrierLookup(ref, auth, current, async (...args) => {
    requests.push(args);
    return match();
  });
  ref.sid = "PN" + "4".repeat(32);
  auth.secret = "changed";
  assert.deepEqual(await Promise.all([check(), check()]), ["Matched", "Matched"]);
  assert.equal(requests.length, 1);
  const [[url, options]] = requests;
  assert.equal(url, "https://api.twilio.com/2010-04-01/Accounts/" + account + "/IncomingPhoneNumbers/" + sid + ".json");
  assert.equal(options.method, "GET");
  assert.equal(options.body, undefined);
  assert.equal(options.redirect, "error");
  assert.equal(options.cache, "no-store");
  assert.equal(options.credentials, "omit");
  assert.equal(options.headers.Authorization, "Basic " + Buffer.from(key.keySid + ":fixture").toString("base64"));
});

test("Telnyx reads only the bound order and preserves pending status", async () => {
  const requests = [];
  const check = makeCarrierLookup(tel, token, current, async (...args) => {
    requests.push(args);
    return Response.json({data: { record_type: "number_order", id: order, customer_reference: "fake",
      connection_id: "123", phone_numbers_count: 1, requirements_met: true, status: "pending",
      phone_numbers: [{phone_number: number, requirements_met: true, status: "pending"}] }});
  });
  assert.equal(await check(), "Pending");
  assert.equal(requests.length, 1);
  const [[url, options]] = requests;
  assert.equal(url, "https://api.telnyx.com/v2/number_orders/" + order);
  assert.equal(options.method, "GET");
  assert.equal(options.headers.Authorization, "Bearer fixture");
});

test("wrong scope, invalid paths and malformed credentials never reach transport", async () => {
  let calls = 0;
  for (const [ref, auth] of [[tw, token], [tel, key], [tw, {...key, shop: "other"}],
    [tw, {...key, account: "other"}], [tel, {...token, connection: "456"}],
    [tel, {...token, token: "x\nx"}], [tw, {...key, secret: ""}], [tw, {...key, keySid: "bad"}],
    [{...tw, sid: "../other"}, key], [{...tel, order: "../other"}, token]]) {
    const check = makeCarrierLookup(ref, auth, current, async () => { calls++; return match(); });
    assert.ok(["Review required", "Lookup unavailable"].includes(await check()));
  }
  assert.equal(calls, 0);
});

test("revocation before dispatch blocks the GET and revocation during it discards a match", async () => {
  let active = true, calls = 0;
  const check = makeCarrierLookup(tw, key, () => active, async () => {
    calls++;
    active = false;
    return match();
  });
  const first = check();
  active = false;
  assert.equal(await first, "Lookup unavailable");
  assert.equal(calls, 0);
  active = true;
  assert.equal(await check(), "Review required");
  assert.equal(calls, 1);
});

test("carrier errors, redirects and invalid JSON stay generic without retry", async () => {
  for (const response of [new Response("", {status: 429}), new Response("", {status: 503}),
    {status: 200, redirected: true, json: () => match().json()}, new Response("invalid"), null]) {
    let calls = 0;
    const check = makeCarrierLookup(tw, key, current, async () => {
      calls++;
      if (!response) throw new Error("sensitive fixture");
      return response;
    });
    assert.equal(await check(), "Lookup unavailable");
    assert.equal(calls, 1);
  }
});

test("timeout aborts the read and releases the slot for a later explicit check", async () => {
  let signal;
  const check = makeCarrierLookup(tw, key, current, async (_, options) => {
    if (signal) return match();
    signal = options.signal;
    return new Promise(() => {});
  }, 20);
  assert.equal(await check(), "Lookup unavailable");
  assert.equal(signal.aborted, true);
  assert.equal(await check(), "Matched");
});
