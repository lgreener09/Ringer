// Regression checks for launch-critical voice and dashboard guardrails.
// Static checks complement, but do not replace, API integration tests.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", "src", ...p.split("/")), "utf8");
const voice = read("lib/voice/assistant.ts");
const webhook = read("app/api/voice/vapi/route.ts");
const dashboard = read("app/dashboard/ui.tsx");
const texts = read("lib/customer-texts.ts");

test("Vapi webhook rejects requests without configured shared secret", () => {
  assert.match(webhook, /!secret\s*\|\|\s*req\.headers\.get\("x-vapi-secret"\)\s*!==\s*secret/);
  assert.match(webhook, /status:\s*401/);
});
test("Vapi webhook rejects malformed JSON payloads", () => {
  assert.match(webhook, /invalid JSON/);
  assert.match(webhook, /invalid webhook message/);
});
test("voice instructions prohibit filler and unnatural date phrasing", () => {
  for (const phrase of ['"hold on a sec"', '"just a sec"', '"give me a moment"']) {
    assert.ok(voice.includes(phrase), phrase);
  }
  assert.match(voice, /December twenty-eighth/);
});
test("voice booking uses a stable call-derived idempotency key", () => {
  assert.match(webhook, /createHash\("sha256"\)/);
  assert.match(webhook, /"ringer\.call"/);
  assert.match(webhook, /const replay = async/);
});
test("dashboard flags overdue active jobs without changing job status", () => {
  assert.match(dashboard, /\["scheduled", "dispatched"\]\.includes\(job\.status\)/);
  assert.match(dashboard, /Overdue · review/);
  assert.doesNotMatch(dashboard, /\.update\(\{\s*status:/);
});
test("customer texts skip demo companies and require configured SMS", () => {
  assert.match(texts, /c\.is_demo\s*\|\|\s*!smsConfigured\(\)/);
  assert.match(texts, /if\s*\(!enabled\(c, kind\)\)/);
});
