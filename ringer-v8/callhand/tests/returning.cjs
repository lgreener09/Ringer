// Run with Node 24 from the callhand directory. No network, credentials or database required.
const test = require("node:test");
const assert = require("node:assert/strict");
const { stripTypeScriptTypes } = require("node:module");
const fs = require("node:fs");
const crypto = require("node:crypto");

// Exercise the source functions with the Supabase and calendar boundaries replaced.
function load(path, scope, exports) {
  const src = stripTypeScriptTypes(fs.readFileSync("src/lib/" + path + ".ts", "utf8"))
    .replace(/^import .*$/gm, "").replace(/export /g, "");
  return Function(...Object.keys(scope), src + "\nreturn {" + exports + "} ")(...Object.values(scope));
}
const identity = load("voice/identity", {
  createHmac: crypto.createHmac, process: {env: {VAPI_SERVER_SECRET: "test-only"}}
}, "bookingCode, digitsFor, normalizedName, phoneKey, phoneVariants");
const {shopCalendar} = load("voice/calendar", {}, "shopCalendar");
const caller = "+14165550123", shop = { id:"a", is_demo:true, timezone:"America/Toronto" };
const now = new Date("2026-12-16T19:00:00Z"), slot = "2026-12-18T15:00:00.000Z";
function fixture() {
  const customers = [{id:"one",name:"Liam",phone:"(416) 555-0123",company_id:"a"}];
  const job = {id:"j1",source:"call",status:"scheduled",urgency:"routine",company_id:"a",customer_id:"one",
    scheduled_start:"2026-12-17T19:00:00.000Z",scheduled_end:"2026-12-17T20:30:00.000Z"};
  const jobs = [job];
  const db = {from(table) {
    const rows = table === "customers" ? customers : jobs;
    let data = rows.slice(), patch;
    return {
      select(){return this}, order(){return this},
      eq(k,v){data=data.filter(row=>row[k]===v);return this},
      in(k,v){data=data.filter(row=>v.includes(row[k]));return this},
      insert(row){const result={id:"two",...row}; rows.push(result);data=[result];return this},
      update(row){patch=row;return this},
      single(){return {data:data[0]}},
      maybeSingle(){if(data.length===1) Object.assign(data[0],patch);return {data:data[0]}},
      then(resolve){resolve({data})}
    };
  }};
  const deps = {...identity, shopCalendar, supabaseAdmin:()=>db, getPlan:()=>({features:{booking:true}}),
    getTradePack:()=>({}),getJobType:()=>({label:"Drain"}),formatLocal:t=>t,
    findOpenSlots:async()=>[{start:slot,label:"Friday 10 AM"}]};
  const {manageVisit}=load("voice/returning",deps,"manageVisit");
  const {upsertCustomer}=load("jobs",deps,"upsertCustomer");
  const code=identity.bookingCode("a","j1",caller);
  const call=(args={},speech="",company=shop,phone=caller,id="call")=>manageVisit(company,
    {name:"liam",code,action:"lookup",...args},phone,id,[{role:"user",message:speech}],now);
  return {job,customers,call,upsertCustomer};
}
test("shared number separates names, reuses formatted variants",async()=>{
  const {customers,upsertCustomer}=fixture();
  assert.equal(await upsertCustomer("a",{name:"  LIAM ",phone:caller},true),"one");
  assert.equal(await upsertCustomer("a",{name:"Dan",phone:caller},true),"two");
  assert.equal(await upsertCustomer("a",{name:"dan",phone:"416-555-0123"},true),"two");
  assert.equal(await upsertCustomer("a",{name:"Other",phone:caller}),"two");
  assert.deepEqual(customers.map(c=>c.name),["Liam","Dan"]);
});
test("tenant, phone, name, reference and demo boundaries",async()=>{
  const {call}=fixture();
  assert.match(await call(),/2026-12-17/);
  assert.match(await call({action:"repeat_issue"}),/Drain/);
  for(const value of [await call({name:"Dan"}),await call({code:"123"}),await call({},"",{...shop,id:"b"}),
    await call({},"",shop,"anonymous"),await call({},"",shop,"+14165550124"),await call({},"",{...shop,is_demo:false})])
    assert.match(value,/couldn't verify/);
});
test("move preserves duration and requires the same call and an offered slot",async()=>{
  const {call,job}=fixture(), args={action:"move",slot};
  assert.match(await call({action:"options",day:"tomorrow"}),/Friday/);
  assert.match(await call({...args,slot:"2026-12-18T16:00:00.000Z"}),/unavailable/);
  const phrase=(await call(args)).split('"')[1];
  const commit={...args,commit:true};
  assert.match(await call(commit,"yes"),/No change/);
  assert.match(await call(commit,phrase,shop,caller,"other"),/No change/);
  assert.match(await call(commit,phrase),/moved/);
  assert.equal(job.scheduled_end,"2026-12-18T16:30:00.000Z");
  assert.match(await call(commit,phrase),/different opening/);
});
test("cancellation needs caller speech and cannot be repeated",async()=>{
  const {call,job}=fixture(),args={action:"cancel"};
  const phrase=(await call(args)).split('"')[1];
  assert.match(await call({...args,commit:true},"no"),/No change/);
  assert.equal(job.status,"scheduled");
  assert.match(await call({...args,commit:true},phrase),/cancelled/);
  assert.match(await call(args),/cannot be changed/);
});
test("never change emergency, dispatched or past jobs",async()=>{
  for(const change of [{urgency:"emergency"},{status:"dispatched"},{scheduled_start:"2026-12-01T10:00Z"}]){
    const {job,call}=fixture();Object.assign(job,change);
    assert.match(await call({action:"cancel"}),/cannot be changed/);
  }
});
