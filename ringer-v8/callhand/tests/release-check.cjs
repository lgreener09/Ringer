const test = require("node:test");
const assert = require("node:assert/strict");
const { inspect } = require("../ops/release-check.cjs");
const cron = {path:"/api/cron/notification-retries",schedule:"* * * * *"};
const others = [{path:"/api/cron/reminders",schedule:"5 17 * * *"},{path:"/api/cron/weekly-report",schedule:"0 13 * * 1"}];
const check = (crons, overrides={}) => inspect(name=>({
  "src/app/terms/page.tsx":"Terms of service",
  "src/app/privacy/page.tsx":"Privacy policy",
  "src/lib/terms.ts":'export const TERMS_VERSION = "fixture";',
  "vercel.json":JSON.stringify({crons:Array.isArray(crons)?[...others,...crons]:crons}),
  ...overrides
})[name]);
test("release check flags draft notices independently from version",()=>{
  assert.deepEqual(check([cron]),[]);
  assert.equal(check([cron],{"src/app/terms/page.tsx":"Draft for review",
    "src/app/privacy/page.tsx":"DRAFT","src/lib/terms.ts":'export const TERMS_VERSION = "fixture-draft";'}).length,3);
});
test("release check fails closed on absent files and malformed, missing or duplicate retries",()=>{
  assert.ok(inspect(()=>{throw Error("missing")}).length);
  for(const entries of [null,[],[cron,cron],[{...cron,schedule:"0 * * * *"}]])
    assert.ok(check(entries).length);
  assert.ok(check([cron],{"vercel.json":"{"}).length);
});

test("release review flags unexpected routes and schedule drift without printing supplied values",()=>{
  for(const crons of [[cron,...others,others[0]],[cron,others[0]],[cron,...others,{path:"private"}],
    [cron,others[1],{...others[0],schedule:"* * * * *"}]]){
    const holds=check([] ,{"vercel.json":JSON.stringify({crons})});
    assert.ok(holds.length);
    assert.doesNotMatch(holds.join(" "),/private/);
  }
});
