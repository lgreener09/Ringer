// Behavioural tests for isolated SMS state rules. No Twilio or database access.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

function loadTs(relative) {
  const source = fs.readFileSync(path.join(__dirname, "..", "src", "lib", relative), "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    reportDiagnostics: true,
  });
  const errors = (output.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error);
  assert.equal(errors.length, 0, ts.formatDiagnosticsWithColorAndContext(errors, {
    getCanonicalFileName: p => p, getCurrentDirectory: () => process.cwd(), getNewLine: () => "\n",
  }));
  const module = { exports: {} };
  // These modules have type-only imports and no runtime dependencies.
  new Function("module", "exports", output.outputText)(module, module.exports);
  return module.exports;
}

const states = loadTs("sms-delivery-state.ts");
const callback = loadTs("twilio-sms-status.ts");

test("SMS state transitions enforce the complete permitted transition matrix", () => {
  const expected = {
    pending: ["sending", "cancelled"],
    sending: ["accepted", "delivered", "failed", "unknown"],
    accepted: ["delivered", "failed", "unknown"],
    delivered: [],
    failed: [],
    unknown: ["accepted", "delivered", "failed", "cancelled"],
    cancelled: [],
  };
  for (const [from, permitted] of Object.entries(expected)) {
    for (const to of Object.keys(expected)) {
      assert.equal(states.canTransitionSms(from, to), permitted.includes(to), `${from} -> ${to}`);
    }
  }
});

test("only unsent pending SMS is eligible for automatic retry", () => {
  for (const status of ["pending", "sending", "accepted", "delivered", "failed", "unknown", "cancelled"]) {
    assert.equal(states.canAutoRetrySms(status), status === "pending", status);
    assert.equal(states.requiresSmsReconciliation(status), status === "unknown", status);
  }
});

test("Twilio status mapping does not mistake sent for delivered", () => {
  const statuses = {
    queued: "accepted", accepted: "accepted", sending: "accepted",
    sent: "accepted", delivered: "delivered",
    failed: "failed", undelivered: "failed", canceled: "failed",
  };
  for (const [input, expected] of Object.entries(statuses)) {
    assert.equal(callback.mapTwilioSmsStatus(input), expected);
    assert.equal(callback.mapTwilioSmsStatus(input.toUpperCase()), expected);
  }
  assert.equal(callback.mapTwilioSmsStatus("mystery"), null);
});

test("SMS callback must be signature verified and SID matched", () => {
  assert.equal(callback.isMatchingSmsCallback("SM123", "SM123", true), true);
  assert.equal(callback.isMatchingSmsCallback("SM123", "SM123", false), false);
  assert.equal(callback.isMatchingSmsCallback("SM123", "SM999", true), false);
  assert.equal(callback.isMatchingSmsCallback(null, "SM123", true), false);
  assert.equal(callback.isMatchingSmsCallback("SM123", null, true), false);
});

test("late accepted callbacks cannot downgrade terminal SMS states", () => {
  for (const terminal of ["delivered", "failed", "cancelled"]) {
    assert.equal(callback.isStaleSmsCallback(terminal, "accepted"), true);
    assert.equal(callback.isStaleSmsCallback(terminal, terminal), true);
    assert.equal(states.canTransitionSms(terminal, "accepted"), false);
  }
  assert.equal(callback.isStaleSmsCallback("accepted", "delivered"), false);
  assert.equal(callback.isStaleSmsCallback("failed", "delivered"), false);
});
