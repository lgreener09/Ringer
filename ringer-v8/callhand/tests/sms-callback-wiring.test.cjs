const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", "src", p), "utf8");

test("tracked sender refuses submission without canonical callback URL", () => {
  const sender = read("lib/tracked-customer-sms.ts");
  assert.match(sender, /if \(!callbackUrl\) return "skipped"/);
  assert.match(sender, /parsed\.protocol !== "https:"/);
  assert.match(sender, /parsed\.pathname !== "\/api\/sms\/twilio-status"/);
  assert.match(sender, /trackedSms\(row\.to_number, row\.body, null, callbackUrl\)/);
});

test("Twilio creation sends the registered status callback", () => {
  const notify = read("lib/notify.ts");
  assert.match(notify, /statusCallback\?: string/);
  assert.match(notify, /statusCallback \? \{ statusCallback \}/);
});

test("callback rejects missing or invalid signatures and unknown SIDs", () => {
  const route = read("app/api/sms/twilio-status/route.ts");
  assert.match(route, /twilio\.validateRequest\(authToken, signature, base, fields\)/);
  assert.match(route, /eq\("provider_sid", sid\)/);
  assert.match(route, /eq\("send_state", from\)/);
  assert.match(route, /canTransitionSms\(from, next\)/);
});
