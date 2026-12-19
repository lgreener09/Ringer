const test = require("node:test");
const assert = require("node:assert/strict");
const {stripTypeScriptTypes} = require("node:module");
const {readFileSync} = require("node:fs");
function load(path, name, deps) {
  const js = stripTypeScriptTypes(readFileSync("src/"+path+".ts","utf8"))
    .replace(/^import .*$/gm,"").replace(/export /g,"");
  return Function(...Object.keys(deps), js+"\nreturn "+name)(...Object.values(deps));
}
const slot="2026-12-21T16:00:00.000Z";
async function inbound(changes={},free=true,save=true,openings=[{start:slot,label:"Monday 11 AM"}]) {
  const sent=[],jobs=[],updates=[];
  const q=new Proxy({}, {get:(_,key)=>{
    if (key==="then") return undefined;
    if (key==="maybeSingle") return ()=>({data:{id:"s",name:"Test",timezone:"America/Toronto",offered_slots:[{start:slot}]}});
    if (key==="update") return patch=>{updates.push(patch);return q};
    return ()=>q;
  }});
  const post=load("app/api/email/inbound/route","POST",{
    process:{env:{POSTMARK_INBOUND_USER:"test",POSTMARK_INBOUND_PASS:"local"}},
    NextResponse:{json:x=>x},supabaseAdmin:()=>({from:()=>q}),getTradePack:()=>({}),
    upsertCustomer:()=>1,slugFromRecipient:()=>1,getPlan:()=>({features:{email:true}}),
    isServiceActive:()=>true,inboundAddress:()=>"",findOpenSlots:async()=>openings,
    getJobType:()=>({duration_minutes:90}),voiceSlotAvailable:async()=>free,
    createJobFromIntake:async(_,job)=>{jobs.push(job);return save?{jobId:"j",start:job.slotStart}:null},
    triageEmail:async()=>({action:"book",chosen_slot_start:slot,customer_phone:"555",address:"Test",
      urgency:"routine",reply_body:"Unsafe draft",...changes}),
    sendEmail:async m=>{sent.push(m.body);return "receipt"},profileToPrompt:()=>"",formatLocal:()=>"Monday 11 AM"
  });
  await post({headers:{get:()=>"Basic "+Buffer.from("test:local").toString("base64")},
    json:()=>({OriginalRecipient:"shop@example.com",FromFull:{Email:"test@example.com"},TextBody:"yes"})});
  return {sent,jobs,updates};
}
test("never confirm a taken, unoffered, missing or unsaved slot",async()=>{
  for(const args of [[{},false],[{chosen_slot_start:null}],[{chosen_slot_start:"other"}],[{},true,false]]) {
    const r=await inbound(...args);
    assert.equal(r.sent.length,0);
    assert.equal(r.updates.at(-1).status,"needs_human");
  }
});
test("confirmation quotes the saved visit, not the draft",async()=>{
  const r=await inbound();
  assert.match(r.sent[0],/Monday 11 AM/);
  assert.doesNotMatch(r.sent[0],/Unsafe draft/);
});
test("emergency email stays visible without a dispatch promise",async()=>{
  for (const action of ["reply","book"]) {
    const r=await inbound({action,urgency:"emergency",chosen_slot_start:null});
    assert.match(r.sent[0],/unconfirmed|No visit/);
    assert.doesNotMatch(r.sent[0],/Unsafe draft/);
    assert.equal(r.updates.at(-1).status,"needs_human");
  }
});
test("both billing routes reject a dispatcher before calling Stripe",async()=>{
  for(const route of ["checkout","portal"]) {
    const post=load("app/api/billing/"+route+"/route","POST",{
      requireCompany:async()=>({role:"dispatcher",company:{}}),NextResponse:{json:(_,init)=>init}});
    assert.equal((await post({})).status,403);
  }
});
test("multi-shop session requires a current membership and preserves role",async()=>{
  let selected;
  const q={select(){return this},eq(){return this},data:[{company_id:"a",role:"owner"},{company_id:"b",role:"dispatcher"}],
    single:()=>({data:{id:"b"}})};
  const get=load("lib/supabase/server","requireCompany",{
    cookies:async()=>({get:()=>({value:selected}),getAll:()=>[]}),
    createServerClient:()=>({auth:{getUser:async()=>({data:{user:{id:"u"}}})},from:()=>q}),
    redirect:path=>{throw Error(path)}});
  for(selected of [undefined,"stale"]) await assert.rejects(get(),/choose-shop/);
  selected="b";
  assert.equal((await get()).role,"dispatcher");
});
test("a failed text can be reclaimed once, uncertain and accepted sends stay locked",async()=>{
  for(const initial of ["failed","unknown","accepted"]) {
    let row, attempts=0;
    const db={from(){
      let patch,filters={};
      return {select(){return this},eq(k,v){filters[k]=v;return this},is(k,v){return this.eq(k,v)},neq(){return this},
        insert(v){this.add=v;return this},update(v){patch=v;return this},
        single(){
          if(this.add){if(row)return {error:{code:"23505"}};row={id:1,...this.add}}
          else if(Object.keys(filters).every(k=>row[k]===filters[k]))Object.assign(row,patch);
          else return {data:null};
          return {data:{id:1}};
        },maybeSingle(){return this.single()}};
    }};
    const send=load("lib/customer-texts","sendCustomerText",{getPlan:()=>({features:{customerTexts:true}}),
      smsConfigured:()=>true,formatLocal:()=>"",supabaseAdmin:()=>db,
      submitSms:async()=>({state:++attempts===1?initial:"accepted"})});
    const run=()=>send({id:"a",name:"shop"},"confirmation",{id:"j",scheduled_start:slot,customerPhone:"555"});
    await run();await Promise.all([run(),run()]);
    assert.equal(attempts,initial==="failed"?2:1);
    assert.equal(row.send_state,initial==="unknown"?"unknown":"accepted");
  }
});
test("plain reply cannot confirm a visit without a booking",async()=>{
 const r=await inbound({action:"reply",chosen_slot_start:null,reply_body:"Your appointment is confirmed for Monday."});
 assert.equal(r.jobs.length,0);
 assert.equal(r.sent.length,1);
 assert.match(r.sent[0],/Monday 11 AM/);
 assert.equal(r.updates.at(-1).offered_slots[0].start,slot);
 assert.ok(!r.sent.some(s=>s.includes("appointment is confirmed")));
});
test("emergency with missing contact details is flagged",async()=>{
 const r=await inbound({action:"reply",urgency:"emergency",chosen_slot_start:null,customer_phone:null,address:null});
 assert.equal(r.jobs.length,0);
 assert.match(r.sent[0],/phone number and service address/);
 assert.equal(r.updates.at(-1).status,"needs_human")
});
test("Stripe rejects failed or zero-row sync and acknowledges a saved row",async()=>{
 let result;
 const q={update(){return this},eq(){return this},select(){return this},single(){return result}};
 const post=load("app/api/stripe/webhook/route","POST",{stripe:()=>({webhooks:{constructEvent:()=>({type:"customer.subscription.updated",data:{object:{id:"s",items:{data:[]},customer:"cu",status:"active"}}})}}),NextResponse:{json:x=>x},env:()=>"",supabaseAdmin:()=>({from:()=>q})});
 const req={headers:{get:()=>""},text:async()=>""};
 for(result of [{error:true},{data:null}])await assert.rejects(post(req),/not saved/);
 result={data:{id:"1"}};assert.equal((await post(req)).received,true);
});
test("Twilio response handling distinguishes refusal from unknown outcome",async()=>{
 let outcome;
 const submit=load("lib/notify","submitSms",{process:{env:{TWILIO_ACCOUNT_SID:"test",TWILIO_AUTH_TOKEN:"test",TWILIO_SMS_FROM:"test"}},env:()=>"",console:{error(){}},twilio:()=>({messages:{create:async()=>{throw {status:outcome}}}})});
 for(const [code,state] of [[400,"failed"],[408,"unknown"],[503,"unknown"],[undefined,"unknown"]]){
 outcome=code;assert.equal((await submit("test","test")).state,state)}
});
test("real scheduling check rejects late conflicts and partial overlaps",async()=>{
 const {shopCalendar}= {shopCalendar:load("lib/voice/calendar","shopCalendar",{})};
 const now=new Date("2026-12-17T15:00Z"),company={id:"s",timezone:"UTC",business_hours:{mon:["08:00","17:00"]}};
 let busy=[[Date.parse("2026-12-21T10:00Z"),Date.parse("2026-12-21T11:00Z")]];
 const q={select(){return this},eq(){return this},in(){return this},gte(){return this},lte(){return {data:[]}}};
 const check=load("lib/scheduling","voiceSlotAvailable",{shopCalendar,calendarBusy:async()=>busy,supabaseAdmin:()=>({from:()=>q}),fromZonedTime:s=>new Date(s+"Z"),formatInTimeZone:(d,z,f)=>f==="HH:mm"?d.toISOString().slice(11,16):d.toISOString().slice(0,10),addMinutes:(d,n)=>new Date(+d+n*60000),addDays:(d,n)=>new Date(+d+n*86400000)});
 const at=h=>check(company,new Date(Date.UTC(2026,11,21,h)).toISOString(),90,undefined,now);
 for(const [h,expected] of [[8,true],[9,false],[10,false],[11,true],[16,false]]) assert.equal(await at(h),expected);
 busy.push([Date.parse("2026-12-21T12:00Z"),Date.parse("2026-12-21T13:00Z")]);
 assert.equal(await at(11),false)
});
test("no openings means staff review without a confirmation",async()=>{
  const r=await inbound({action:"reply",chosen_slot_start:null},true,true,[]);
  assert.deepEqual(r.sent,[]);
  assert.equal(r.updates.at(-1).status,"needs_human");
});
test("missing address prompts for details without offering a slot",async()=>{
  const r=await inbound({action:"reply",chosen_slot_start:null,address:null});
  assert.match(r.sent[0],/service address/);
  assert.doesNotMatch(r.sent[0],/Unsafe draft|Monday/);
  assert.deepEqual(r.updates.at(-1).offered_slots,[]);
});

test("voice intake rejects malformed batches before processing any booking", async()=>{
  let reads=0;
  const post=load("app/api/voice/vapi/route","POST",{
    process:{env:{VAPI_SERVER_SECRET:"test-only"}},
    NextResponse:{json:(body,opts)=>opts.status},
    supabaseAdmin:()=>{reads++;throw Error("unexpected database read")}
  });
  const send=(body,key="test-only")=>post({headers:{get:()=>key},json:async()=>JSON.parse(body)});
  assert.equal(await send("{}", "wrong"),401);
  for(const body of ["{","null","{}",'{"message":{}}']) assert.equal(await send(body),400);
  const valid={id:"one",function:{name:"book_job",arguments:{}}};
  for(const toolCallList of [null,{},[valid,null],[valid,{id:"two"}],[{...valid,id:""}]]){
    assert.equal(await send(JSON.stringify({message:{type:"tool-calls",phoneNumber:{number:"+14165550123"},toolCallList}})),400);
  }
  assert.equal(reads,0);
});
