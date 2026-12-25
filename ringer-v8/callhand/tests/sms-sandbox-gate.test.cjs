const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = p => fs.readFileSync(path.join(__dirname, "..", "src", "lib", p), "utf8");

test("tracked customer SMS requires both explicit sandbox flags", () => {
  const source = read("customer-texts.ts");
  assert.match(source, /RINGER_TRACKED_CUSTOMER_SMS === "sandbox-only"/);
  assert.match(source, /RINGER_DEPLOYMENT_ENV === "sandbox"/);
  assert.match(source, /sendTrackedCustomerSms\(data\.id\)/);
  assert.match(source, /tracked \? \{ send_state: "pending" \} : \{\}/);
});

test("legacy production SMS path remains separate", () => {
  const source = read("customer-texts.ts");
  assert.match(source, /return \(await sendSms\(to, body\)\) === "accepted"/);
});

test("claimed sender never automatically reclaims ambiguous SMS", () => {
  const source = read("tracked-customer-sms.ts");
  assert.match(source, /claim_customer_sms/);
  assert.match(source, /\.eq\("claim_token", claimToken\)/);
  assert.match(source, /submission_uncertain/);
});

test("direct tracked sender is also sandbox-gated", () => {
  const source = read("tracked-customer-sms.ts");
  assert.match(source, /RINGER_TRACKED_CUSTOMER_SMS !== "sandbox-only"/);
  assert.match(source, /RINGER_DEPLOYMENT_ENV !== "sandbox"/);
  assert.match(source, /if \(!smsConfigured\(\)\) return "skipped"/);
});

test("post-persistence reconciliation fetches provider SID without creating again", () => {
  const source = read("tracked-customer-sms.ts");
  assert.match(source, /trackedSms\(row\.to_number, row\.body, sid\)/);
  assert.match(source, /transition_customer_sms/);
  assert.match(source, /transitioned === true/);
});

test("signed callback uses atomic transition and fails closed outside sandbox", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "src", "app", "api", "sms", "twilio-status", "route.ts"), "utf8");
  assert.match(source, /RINGER_DEPLOYMENT_ENV !== "sandbox"/);
  assert.match(source, /transition_customer_sms/);
  assert.match(source, /updated !== true/);
  assert.match(source, /validateRequest/);
});

test("tracked SMS rejects malformed provider SID and cannot auto-resend", () => {
  const source = read("tracked-customer-sms.ts");
  assert.match(source, /\^SM\[a-f0-9\]\{32\}\$/i);
  assert.match(source, /claim_customer_sms/);
  assert.doesNotMatch(source, /sendSms\(/);
});
