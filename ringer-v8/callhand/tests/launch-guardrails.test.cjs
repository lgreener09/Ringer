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

test("inactive non-demo lines reject booking tools", () => {
  assert.match(webhook, /line inactive/);
  assert.match(webhook, /status:\s*403/);
});
test("booking conflicts ask for fresh availability instead of promising a slot", () => {
  assert.match(webhook, /23P01/);
  assert.match(webhook, /check_availability again/);
});
test("invalid and out-of-hours appointment times are rejected", () => {
  assert.match(webhook, /Invalid date or time/);
  assert.match(webhook, /Time outside booking hours/);
});
test("call reports require an identified call", () => {
  assert.match(webhook, /missing call id/);
  assert.match(webhook, /status:\s*400/);
});
test("emergency intake cannot create a scheduled slot", () => {
  assert.match(webhook, /args\.urgency === "emergency"/);
  assert.match(webhook, /args\.slot_start = ""/);
});
test("customer text templates include first-contact opt-out", () => {
  assert.match(texts, /Reply STOP to opt out/);
  assert.match(texts, /c\.is_demo/);
});

test("SMS throttling fails closed if recent-send history cannot be queried", () => {
  assert.match(texts, /error: recentLookupError/);
  assert.match(texts, /if \(recentLookupError \|\| count === null\) return false/);
});
test("SMS includes opt-out without a fragile prior-send lookup", () => {
  assert.doesNotMatch(texts, /priorLookupError/);
  assert.match(texts, /const body = textBody\(c, kind, job \?\? undefined\)/);
});

test("every service text includes opt-out even when send history is ambiguous", () => {
  assert.match(texts, /const optOut = " Reply STOP to opt out\."/);
  assert.doesNotMatch(texts, /firstToNumber \? " Reply STOP to opt out\."/);
});

const smsStates = read("lib/sms-delivery-state.ts");
test("SMS delivery state model has explicit terminal states", () => {
  assert.match(smsStates, /delivered: \[\]/);
  assert.match(smsStates, /failed: \[\]/);
  assert.match(smsStates, /cancelled: \[\]/);
});
test("ambiguous SMS submissions cannot be automatically retried", () => {
  assert.match(smsStates, /return status === "pending"/);
  assert.match(smsStates, /return status === "unknown"/);
  assert.match(smsStates, /unknown: \["accepted", "delivered", "failed", "cancelled"\]/);
});

test("SMS transition guard refuses duplicate and out-of-order transitions", () => {
  assert.match(smsStates, /return allowed\[from\]\.includes\(to\)/);
  assert.doesNotMatch(smsStates, /return from === to/);
});
test("SMS cannot transition directly from pending to delivered", () => {
  assert.match(smsStates, /pending: \["sending", "cancelled"\]/);
});
test("SMS sending may receive a verified immediate delivery callback", () => {
  assert.match(smsStates, /sending: \["accepted", "delivered", "failed", "unknown"\]/);
});
test("SMS accepted submissions can be reconciled without resending", () => {
  assert.match(smsStates, /accepted: \["delivered", "failed", "unknown"\]/);
});
test("SMS terminal delivery cannot be reversed", () => {
  assert.match(smsStates, /delivered: \[\]/);
  assert.match(smsStates, /failed: \[\]/);
});
test("SMS unknown submissions cannot return to pending or sending", () => {
  assert.match(smsStates, /unknown: \["accepted", "delivered", "failed", "cancelled"\]/);
  assert.doesNotMatch(smsStates, /unknown: \[[^\]]*"sending"/);
});

const smsCallback = read("lib/twilio-sms-status.ts");
test("Twilio sent is accepted, not delivered", () => {
  assert.match(smsCallback, /case "sent":[\s\S]*?return "accepted"/);
  assert.match(smsCallback, /case "delivered":[\s\S]*?return "delivered"/);
});
test("Twilio failed and undelivered statuses map to failed", () => {
  assert.match(smsCallback, /case "undelivered":/);
  assert.match(smsCallback, /return "failed"/);
});
test("Twilio callback requires signature verification and exact SID match", () => {
  assert.match(smsCallback, /signatureVerified && !!expectedSid && expectedSid === callbackSid/);
});
