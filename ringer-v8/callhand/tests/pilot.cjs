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
async function inbound(changes={},free=true,save=true) {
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
    isServiceActive:()=>true,inboundAddress:()=>"",findOpenSlots:async()=>[],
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
