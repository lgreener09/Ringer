const test = require("node:test");
const assert = require("node:assert/strict");
const { stripTypeScriptTypes } = require("node:module");
const fs = require("node:fs");

function load(path, scope, name) {
  const source = stripTypeScriptTypes(fs.readFileSync("src/" + path + ".ts", "utf8"))
    .replace(/^import .*$/gm, "").replace(/export /g, "");
  return Function(...Object.keys(scope), source + "\nreturn " + name)(...Object.values(scope));
}

function reports({watchError = false, linked = false, routing, link, unavailable} = {}) {
  const row = {}, watch = {}, followups = [], usage = [];
  const shop = {id:"fixture", owner_phone:"(416) 555-0123", oncall_phone:"4165550124"};
  const db = { from(table) {
    const filters = {};
    return {
      select(){ return this; },
      eq(k,v){ filters[k]=v; return this; },
      maybeSingle(){
        if(table === unavailable) throw Error("offline");
        if(table === "companies") return routing ?? {data:shop};
        assert.equal(table,"calls");
        assert.deepEqual(filters,{company_id:shop.id,vapi_call_id:"call"});
        return link ?? {data:{...row,job_id:linked ? "linked" : null}};
      },
      upsert(values){
        if(table==="calls" && unavailable==="report-write") throw Error("private");
        if(table === "call_watch"){Object.assign(watch,values);return {error:watchError};}
        assert.equal(table,"calls");
        Object.assign(row,values);
        return {};
      }
    };
  }};
  const post = load("app/api/voice/vapi/route", {
    phoneKey:load("lib/voice/identity", {}, "phoneKey"),
    process:{env:{VAPI_SERVER_SECRET:"fixture"}}, supabaseAdmin:()=>db,
    NextResponse:{json:(_,opts)=>opts?.status ?? 200}, console:{error(){}},
    sendCustomerText:async (_,kind,job,caller)=>{
      followups.push([kind,caller]);
      if(unavailable==="provider") throw Error("unknown delivery");
    },
    afterCallUsage:async ()=>usage.push(true)
  }, "POST");
  function report(fields, number) {
    const message = {type:"end-of-call-report", phoneNumber:{number:"line"},
      call:{id:"call",customer:{number}}, ...fields};
    return post({headers:{get:()=>"fixture"},json:async()=>({message})});
  }
  return {report,row,watch,followups,usage};
}
const short = {endedReason:"customer-ended-call",durationSeconds:12};
const caller = "+14165550125";

test("partial report retries preserve missed-call reason, duration and callback number", async()=>{
  const f = reports();
  assert.equal(await f.report(short,caller),200);
  assert.equal(await f.report({endedReason:" ",durationSeconds:null}),200);
  assert.equal(f.row.ended_reason,short.endedReason);
  assert.equal(f.row.duration_seconds,12);
  assert.equal(f.row.from_number,caller);
  assert.deepEqual(f.followups,[["missed_call",caller]]);
});

test("unknown durations, staff numbers and linked visits suppress automatic follow-up", async()=>{
  const f = reports();
  for (const durationSeconds of [undefined,null,-1,"20",NaN,Infinity,90]) {
    await f.report({...short,durationSeconds},caller);
  }
  for (const phone of ["+14165550123","+14165550124","anonymous"]) await f.report(short,phone);
  assert.deepEqual(f.followups,[]);
  const linked = reports({linked:true});
  await linked.report(short,caller);
  assert.deepEqual(linked.followups,[]);
});

test("a failed watch write asks for a retry without downstream effects", async()=>{
  const f = reports({watchError:true});
  assert.equal(await f.report(short,caller),503);
  assert.deepEqual([f.followups,f.usage],[[],[]]);
});

function emergencyBatch(ages, loseOwner = false, outage = false) {
  const claims = [], emails = [], saved = [], polls = [];
  const dispatch = ages.map((age,i)=>({
    id:"dispatch"+i, job_id:"job"+i, company_id:"shop", emergency:true, kind:"dispatch",
    attempts:1, lease:"lease", sid:"sid"+i, created_at:new Date(Date.now()-age).toISOString()
  }));
  const first = [...dispatch];
  if (loseOwner) first.push({...dispatch[0],kind:"owner",id:"lost"});
  const due = dispatch.filter((_,i)=>ages[i]>=120000)
    .map(r=>({...r,kind:"escalation",sid:null,id:"email"+r.id}));
  const db = {
    rpc(name,args){
      assert.equal(name,"claim_notification_outbox");
      claims.push(args.p_limit);
      return {data:claims.length===1 ? first : due.slice(0,args.p_limit)};
    },
    from(table){
      const filters = {};
      let patch;
      return {
        select(){return this;}, eq(k,v){filters[k]=v;return this;},
        update(v){patch=v;return this;},
        single(){
          if(table==="companies") return {data:{id:"shop",is_demo:false}};
          if(table==="jobs") return {data:{id:filters.id,company_id:"shop",status:"new",urgency:"emergency"}};
          assert.equal(table,"notification_outbox");
          if(filters.id==="lost") return {data:null};
          saved.push(patch.status);
          return {data:{id:filters.id}};
        }
      };
    }
  };
  const run = load("lib/notification-outbox", {
    supabaseAdmin:()=>db,
    trackedSms:async (to,body,sid)=>{
      assert.ok(sid && !to && !body);
      polls.push([to,body,sid]);
      if(outage)throw Error("synthetic polling outage");
      return {sid,status:"queued"};
    },
    escalateEmergency:async id=>{emails.push(id);if(outage && id==="job0")throw Error("synthetic email failure")}
  },"processNotificationOutbox");
  return {run,claims,emails,saved,polls};
}

test("overdue dispatch polls claim multiple emergency emails in one bounded follow-up", async()=>{
  const f=emergencyBatch([150000,180000,1000]);
  assert.deepEqual(await f.run(),{accepted:3,emailed:2});
  assert.deepEqual(f.claims,[25,2]);
  assert.deepEqual(f.emails.sort(),["job0","job1"]);
});

test("a lost owner lease still surfaces an error after processing the dispatch escalation",async()=>{
  const f=emergencyBatch([150000],true);
  await assert.rejects(f.run(),/Notification processing incomplete/);
  assert.deepEqual(f.claims,[25,1]);
  assert.deepEqual(f.emails,["job0"]);
  assert.deepEqual(f.saved,["accepted","emailed"]);
});

test("fresh unconfirmed dispatch does not request a premature escalation",async()=>{
  const f=emergencyBatch([1000]);
  assert.deepEqual(await f.run(),{accepted:1});
  assert.deepEqual(f.claims,[25]);
  assert.deepEqual(f.emails,[]);
});

test("empty report retries cannot erase details needed to review a missed call",async()=>{
  const f=reports();
  const recordingUrl="https://example.invalid/synthetic";
  await f.report({analysis:{summary:"Fixture"},artifact:{transcript:"Sample",recordingUrl}},caller);
  await f.report({summary:" ",artifact:{transcript:null,recordingUrl:""}});
  await f.report({});
  assert.deepEqual([f.row.summary,f.row.transcript,f.row.recording_url],["Fixture","Sample",recordingUrl]);
  await f.report({analysis:{summary:" "},summary:"Updated"});
  assert.equal(f.row.summary,"Updated");
  assert.deepEqual(f.followups,[]);
});

test("missed call cooldown requires a confirmed zero for the same shop and number",async()=>{
  for(const history of [{count:1},{count:null},{},{count:0,error:true},new Error("offline"),{count:0}]){
    const effects=[],filters=[];
    const db={from(){return this},select(){return this},eq(k,v){filters.push([k,v]);return this},
      async gte(){if(history instanceof Error)throw history;return history},
      async insert(){effects.push("insert");return {error:null}}};
    const send=load("lib/customer-texts",{
      supabaseAdmin:()=>db,smsConfigured:()=>true,getPlan:()=>({features:{missedCallTextBack:true}}),
      sendSms:async()=>{effects.push("stub");return "accepted"}
    },"sendCustomerText");
    const ok=await send({id:"shop",name:"Fixture"},"missed_call",null,caller);
    assert.deepEqual(filters.slice(0,2),[["company_id","shop"],["to_number",caller]]);
    const allowed=history.count===0 && !history.error;
    assert.equal(ok,allowed);
    assert.deepEqual(effects,allowed?["insert","stub"]:[]);
  }
});

test("routing outages request retry while a confirmed unknown line returns 404",async()=>{
  for(const opts of [{routing:{error:true}},{routing:{}},{routing:{data:{}}},{unavailable:"companies"},{routing:{data:null}}]){
    const f=reports(opts);
    assert.equal(await f.report(short,caller),opts.routing?.data===null?404:503);
    assert.deepEqual([f.row,f.followups,f.usage],[{},[],[]]);
  }
});
test("incomplete job links suppress optional follow-up without replaying a saved call",async()=>{
  for(const opts of [{link:{data:{}}},{link:{data:null}},{link:{data:{job_id:""}}},
      {link:{error:true,data:{job_id:null}}},{unavailable:"calls"},{unavailable:"provider"}]){
    const f=reports(opts);
    assert.equal(await f.report(short,caller),200);
    assert.deepEqual(f.followups,opts.unavailable==="provider"?[["missed_call",caller]]:[]);
    assert.deepEqual(f.usage,[true]);
    assert.equal(f.row.vapi_call_id,"call");
  }
});

test("overdue poll outage escalates independently even when one synthetic email fails",async()=>{
  const f=emergencyBatch([150000,180000,1000],false,true);
  const totals=await f.run();
  assert.deepEqual(totals,{accepted:3,pending:1,emailed:1});
  assert.deepEqual(f.claims,[25,2]);
  assert.deepEqual(f.emails.sort(),["job0","job1"]);
  assert.deepEqual(f.polls,[["","","sid0"],["","","sid1"],["","","sid2"]]);
});

test("an anonymous retry preserves the caller on the report and review record",async()=>{
  const f=reports();
  await f.report(short,caller);
  for(const value of ["anonymous","private"," ","unavailable"])
    assert.equal(await f.report(short,value),200);
  assert.equal(f.row.from_number,caller);
  assert.equal(f.watch.caller,caller);
  assert.deepEqual(f.followups,[["missed_call",caller]]);
});

test("conflicting callback sources cannot trigger follow-up but equivalent formats agree",async()=>{
  const f=reports();
  await f.report({...short,customer:{number:"+14165550198"}},caller);
  assert.equal(f.row.from_number,undefined);
  assert.equal(f.watch.caller,undefined);
  assert.equal(f.watch.finished,true);
  assert.deepEqual(f.followups,[]);
  await f.report({...short,customer:{number:"(416) 555-0125"}},caller);
  assert.deepEqual(f.followups,[["missed_call",caller]]);
});

test("padded call IDs cannot split one conversation into duplicate review records",async()=>{
  const f=reports();
  assert.equal(await f.report({...short,call:{id:" call ",customer:{number:caller}}}),400);
  assert.deepEqual([f.row,f.watch,f.followups,f.usage],[{},{},[],[]]);
});

test("follow-up uses the same 90-second boundary as the stored report",async()=>{
  for(const [seconds,expected] of [[89.49,1],[89.5,0],[89.99,0],[90,0]]){
    const f=reports();
    await f.report({...short,durationSeconds:seconds},caller);
    assert.equal(f.row.duration_seconds,Math.round(seconds));
    assert.equal(f.followups.length,expected);
  }
});

test("only an unchanged saved report for this shop, caller and call permits follow-up",async()=>{
  const saved={company_id:"fixture",vapi_call_id:"call",job_id:null,from_number:caller,
    duration_seconds:12,ended_reason:short.endedReason};
  for(const change of [{company_id:"other"},{vapi_call_id:"other"},{from_number:"+14165550198"},
      {duration_seconds:150},{ended_reason:"assistant-ended-call"},{job_id:"booked"}]){
    const f=reports({link:{data:{...saved,...change}}});
    assert.equal(await f.report(short,caller),200);
    assert.deepEqual(f.followups,[]);
    assert.equal(f.watch.finished,true);
  }
});

test("conflicting shop destinations cannot write call records or request follow-up",async()=>{
  for(const number of ["other"," line ",42,{}]){
    const f=reports();
    assert.equal(await f.report({...short,call:{id:"call",phoneNumber:{number},customer:{number:caller}}}),404);
    assert.deepEqual([f.row,f.watch,f.usage,f.followups],[{},{},[],[]]);
  }
  const f=reports();
  assert.equal(await f.report({...short,call:{id:"call",phoneNumber:{number:"line"},customer:{number:caller}}}),200);
  assert.equal(f.row.company_id,"fixture");
});

test("a lookup returning a different shop line cannot accept a report",async()=>{
  for(const data of [{id:"foreign",ai_phone_number:"other"},{id:" "},{id:42}]){
    const f=reports({routing:{data}});
    assert.equal(await f.report(short,caller),503);
    assert.deepEqual([f.row,f.watch,f.usage,f.followups],[{},{},[],[]]);
  }
});

test("an interrupted report write requests retry without claiming completion",async()=>{
  const f=reports({unavailable:"report-write"});
  assert.equal(await f.report(short,caller),503);
  assert.deepEqual([f.watch,f.row,f.followups,f.usage],[{},{},[],[]]);
});
