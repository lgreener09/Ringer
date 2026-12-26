// No network, database or paid SMS. Execute the actual tracked sender with stubs.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const source = fs.readFileSync(path.join(__dirname, "../src/lib/tracked-customer-sms.ts"), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020
}}).outputText;
const SID = "SM" + "a".repeat(32);

function harness({ enabled = true, claim = true, provider = "sent", reconcile = "sent", early = null, production = false } = {}) {
  const calls = { creates: 0, fetches: 0, claims: 0, transitions: 0, updates: 0 };
  const row = { id: "test-id", to_number: "+14165550123", body: "Test only", send_state: "sending", claim_token: "token" };
  const db = {
    rpc: async (name) => {
      if (name === "claim_customer_sms") { calls.claims++; return { data: claim, error: null }; }
      if (name === "transition_customer_sms") { calls.transitions++; return { data: true, error: null }; }
      throw Error("unexpected RPC: " + name);
    },
    from: (table) => ({
      select: () => ({
        eq: () => table === "customer_sms_callback_inbox"
          ? { maybeSingle: async () => ({ data: early, error: null }) }
          : { eq: () => ({ single: async () => ({ data: row, error: null }) }) }
      }),
      update: () => ({
        eq: () => ({ eq: () => ({ eq: () => ({
          select: () => ({ maybeSingle: async () => { calls.updates++; return { data: { id: row.id }, error: null }; } })
        }) }) })
      })
    })
  };
  const notify = {
    smsConfigured: () => true,
    trackedSms: async (_to, _body, sid) => {
      if (sid) { calls.fetches++; return { sid, status: reconcile, errorCode: null }; }
      calls.creates++;
      if (provider === "timeout") throw Object.assign(new Error("timeout"), { code: "ETIMEDOUT" });
      return { sid: SID, status: provider, errorCode: null };
    }
  };
  const exports = {};
  const mockRequire = (name) => {
    if (name === "@/lib/supabase/admin") return { supabaseAdmin: () => db };
    if (name === "@/lib/notify") return notify;
    throw Error("unexpected import: " + name);
  };
  new Function("require", "exports", "crypto", compiled)(mockRequire, exports, { randomUUID: () => "token" });
  const prior = {
    RINGER_TRACKED_CUSTOMER_SMS: process.env.RINGER_TRACKED_CUSTOMER_SMS,
    RINGER_DEPLOYMENT_ENV: process.env.RINGER_DEPLOYMENT_ENV,
    TWILIO_SMS_STATUS_CALLBACK_URL: process.env.TWILIO_SMS_STATUS_CALLBACK_URL,
    VERCEL_ENV: process.env.VERCEL_ENV
  };
  process.env.RINGER_TRACKED_CUSTOMER_SMS = enabled ? "sandbox-only" : "off";
  process.env.RINGER_DEPLOYMENT_ENV = "sandbox";
  process.env.VERCEL_ENV = production ? "production" : "preview";
  process.env.TWILIO_SMS_STATUS_CALLBACK_URL = "https://sandbox.example.test/api/sms/twilio-status";
  return {
    calls, send: () => exports.sendTrackedCustomerSms("test-id"),
    restore: () => {
      for (const [k,v] of Object.entries(prior)) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
    }
  };
}

test("mocked accepted SMS: one create and one read-only reconciliation", async () => {
  const h = harness();
  try {
    assert.equal(await h.send(), "accepted");
    assert.equal(h.calls.creates, 1);
    assert.equal(h.calls.fetches, 1);
    assert.equal(h.calls.updates, 1);
  } finally { h.restore(); }
});

test("mocked delivered SMS: reconcile via atomic transition without resend", async () => {
  const h = harness({ reconcile: "delivered" });
  try {
    assert.equal(await h.send(), "delivered");
    assert.equal(h.calls.creates, 1);
    assert.equal(h.calls.fetches, 1);
    assert.equal(h.calls.transitions, 1);
  } finally { h.restore(); }
});

test("mocked timeout: ambiguous submission is never retried", async () => {
  const h = harness({ provider: "timeout" });
  try {
    assert.equal(await h.send(), "unknown");
    assert.equal(h.calls.creates, 1);
    assert.equal(h.calls.fetches, 0);
  } finally { h.restore(); }
});

test("mocked duplicate claim: no provider submission", async () => {
  const h = harness({ claim: false });
  try {
    assert.equal(await h.send(), "skipped");
    assert.equal(h.calls.creates, 0);
  } finally { h.restore(); }
});

test("mocked production gate: no claim or provider submission", async () => {
  const h = harness({ enabled: false });
  try {
    assert.equal(await h.send(), "skipped");
    assert.equal(h.calls.claims, 0);
    assert.equal(h.calls.creates, 0);
  } finally { h.restore(); }
});

test("early delivered callback inbox resolves without provider fetch or resend", async () => {
  const h = harness({ early: { provider_status: "delivered", error_code: null } });
  try {
    assert.equal(await h.send(), "delivered");
    assert.equal(h.calls.creates, 1);
    assert.equal(h.calls.fetches, 0);
    assert.equal(h.calls.transitions, 1);
  } finally { h.restore(); }
});

test("early failed callback inbox resolves without provider fetch or resend", async () => {
  const h = harness({ early: { provider_status: "failed", error_code: "30005" } });
  try {
    assert.equal(await h.send(), "failed");
    assert.equal(h.calls.creates, 1);
    assert.equal(h.calls.fetches, 0);
    assert.equal(h.calls.transitions, 1);
  } finally { h.restore(); }
});

test("Vercel production hard-stop blocks tracked SMS even with sandbox flags", async () => {
  const h = harness({ production: true });
  try {
    assert.equal(await h.send(), "skipped");
    assert.equal(h.calls.claims, 0);
    assert.equal(h.calls.creates, 0);
    assert.equal(h.calls.fetches, 0);
  } finally { h.restore(); }
});
