const test = require("node:test");
const assert = require("node:assert/strict");
const { stripTypeScriptTypes } = require("node:module");
const fs = require("node:fs");

function load(path, scope, names) {
  const src = stripTypeScriptTypes(fs.readFileSync("src/" + path + ".ts", "utf8"))
    .replace(/^import .*$/gm, "").replace(/export /g, "");
  return Function(...Object.keys(scope), src + "\nreturn {" + names + "} ")(...Object.values(scope));
}

function fixture() {
  const jobs = new Map(), attempts = [];
  const fail = kind => async () => { attempts.push(kind); throw Error("offline"); };
  const db = { from(table) {
    const filters = {};
    let row;
    return {
      select(){return this}, eq(k,v){filters[k]=v;return this}, order(){return this}, limit(){return this},
      insert(v){row=v;return this}, upsert(){return {}},
      async maybeSingle(){
        if(table !== "jobs") return {data:null};
        assert.ok(filters.company_id && filters.id && filters.source === "call");
        return {data:jobs.get(filters.id)};
      },
      async single(){
        if(table === "customers") return {data:{id:"customer"}};
        if(jobs.has(row.id)) return {error:{code:"23505"}};
        jobs.set(row.id,{...row,customer:{name:"Sam",phone:"+14165550123"}});
        return {data:row};
      }
    };
  }};
  const deps = {
    ...load("lib/voice/identity", {}, "phoneKey, normalizedName"),
    ...load("lib/voice/calendar", {}, "shopCalendar"),
    validCallerId:s=>s, createHash:require("node:crypto").createHash,
    supabaseAdmin:()=>db, getTradePack:()=>({}), getJobType:()=>({id:"tap",label:"Tap",duration_minutes:60}),
    getPlan:()=>({features:{booking:true}}), sendJobCard:fail("crew"), sendOwnerSummary:fail("owner"),
    sendCustomerText:fail("customer"), console:{error(){}}, isSlotFree:async()=>true,
    formatLocal:s=>s, formatInTimeZone:(d,tz,fmt)=>fmt==="yyyy-MM-dd"?d.toISOString().slice(0,10):
      fmt==="HH:mm"?d.toISOString().slice(11,16):d.toISOString().slice(0,-1).replace("T"," ")
  };
  const {createJobFromIntake}=load("lib/jobs",deps,"createJobFromIntake");
  const {runTool}=load("app/api/voice/vapi/route",{...deps,createJobFromIntake},"runTool");
  const hours=Object.fromEntries("sun mon tue wed thu fri sat".split(" ").map(d=>[d,["08:00","17:00"]]));
  const company={id:"a",timezone:"UTC",business_hours:hours};
  const date=deps.shopCalendar("UTC").days[2].key;
  const book=(args={},id="a",call="one")=>runTool({...company,id},"book_job",
    {customer_name:"Sam",callback_number:"+14165550123",urgency:"emergency",...args},{call:{id:call}});
  return {jobs,attempts,book,date,createJobFromIntake,company};
}
test("concurrent emergency retries persist once despite all three providers throwing",async()=>{
  const {jobs,attempts,book}=fixture();
  const results=await Promise.all([book(),book(),book()]);
  for(const result of results) assert.match(result,/recorded your emergency/);
  assert.equal(jobs.size,1);
  assert.deepEqual(attempts,["crew","owner","customer"]);
  await book({},"b");
  assert.equal(jobs.size,2);
});
test("scheduled replay, changed time, cancelled visit and closing boundary",async()=>{
  const {jobs,attempts,book,date}=fixture();
  const at=time=>book({urgency:"routine",slot_start:date+"T"+time+":00Z"});
  assert.match(await at("16:30"),/outside booking/);
  assert.equal(jobs.size,0);
  assert.match(await at("16:00"),/^Booked/);
  assert.match(await at("16:00"),/^Booked/);
  assert.match(await at("15:00"),/No change/);
  [...jobs.values()][0].status="cancelled";
  assert.match(await at("16:00"),/No change/);
  assert.equal(jobs.size,1);
  assert.equal(attempts.length,3);
});
test("no write without a call ID",async()=>{
  const {book,jobs}=fixture();
  assert.match(await book({},"a",""),/Unable to verify/);
  assert.equal(jobs.size,0);
});
test("manual demo intake never contacts notification providers",async()=>{
  const {createJobFromIntake,company,attempts}=fixture();
  await createJobFromIntake({...company,is_demo:true},{source:"manual",urgency:"emergency"});
  assert.deepEqual(attempts,[]);
});
