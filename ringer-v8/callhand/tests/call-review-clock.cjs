const test = require("node:test");
const assert = require("node:assert/strict");
const { stripTypeScriptTypes } = require("node:module");
const source = require("node:fs").readFileSync("src/app/dashboard/call-review.tsx","utf8");
const formatter = source.slice(source.indexOf("function displayTime("),source.indexOf("return <section"));
const clock = Function("timezone",stripTypeScriptTypes(formatter)+"\nreturn displayTime");

test("Toronto missed calls in the repeated hour show distinct UTC offsets",()=>{
  const local = clock("America/Toronto");
  const first = local("2027-11-07T05:30:00Z");
  const second = local("2027-11-07T01:30:00-05:00");
  assert.match(first,/1:30.*GMT-4/);
  assert.match(second,/1:30.*GMT-5/);
});
test("missing offsets never become server-local callback times and invalid zones use UTC",()=>{
  const local = clock("America/Toronto");
  for(const value of [null,{},"","2027-11-07T01:30:00","badZ"])
    assert.equal(local(value),"Time unavailable");
  assert.equal(clock("invalid")("2027-11-07T01:30:00-05:00"),"2027-11-07 06:30 UTC");
});
