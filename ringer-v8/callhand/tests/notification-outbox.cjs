const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

test("dispatch is queued before immediate send attempt", () => {
  const jobs = read("src/lib/jobs.ts");
  assert.match(jobs, /await queueDispatch\(company\.id, card, "dispatch", destination\)/);
  assert.ok(jobs.indexOf('await queueDispatch(company.id, card, "dispatch"') < jobs.indexOf("await processNotificationOutbox(25)"));
});
test("demo calls never dispatch", () => {
  const jobs = read("src/lib/jobs.ts");
  assert.ok(jobs.indexOf("if (company.is_demo) return result") < jobs.indexOf("await queueDispatch"));
});
test("retry queue has bounded attempts and explicit exhaustion", () => {
  const outbox = read("src/lib/notification-outbox.ts");
  assert.match(outbox, /item\.attempts >= 5/);
  assert.match(outbox, /"exhausted"/);
  assert.match(outbox, /"pending"/);
  assert.match(outbox, /"accepted"/);
});
test("cron endpoint requires authorization", () => {
  const cron = read("src/app/api/cron/notification-retries/route.ts");
  assert.match(cron, /cronAuthorized\(req\)/);
  assert.match(cron, /status: 401/);
});
test("database claim is service-role only and uses skip locked", () => {
  const sql = read("supabase/migrations/0006_notification_outbox.sql");
  assert.match(sql, /auth\.role\(\) <> 'service_role'/);
  assert.match(sql, /for update skip locked/i);
  assert.match(sql, /revoke all on function public\.claim_notification_outbox/i);
});
test("SMS acceptance is not presented as proof of delivery", () => {
  const outbox = read("src/lib/notification-outbox.ts");
  assert.match(outbox, /not a handset delivery confirmation/);
});
