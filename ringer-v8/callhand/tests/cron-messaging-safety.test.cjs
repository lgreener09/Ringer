const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const ts=require("typescript");
function load(path, deps={}, env={}, DateImpl=Date){
  const js=ts.transpileModule(fs.readFileSync(path,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exports={};new Function("require","exports","process","Date","console",js)(name=>{assert.ok(Object.hasOwn(deps,name),"Unexpected module "+name);return deps[name]},exports,{env},DateImpl,{error(){}});return exports;
}
const cronPath="src/lib/cron.ts";
const response={NextResponse:{json:(body,{status=200}={})=>({body,status})}};
const req=(token="fixture-secret")=>new Request("https://example.test/api/cron",{headers:{authorization:"Bearer "+token}});
const env=(extra={})=>({VERCEL_ENV:"production",CRON_SECRET:"fixture-secret",...extra});
const routes={
  reminders:"src/app/api/cron/reminders/route.ts",
  outbox:"src/app/api/cron/notification-retries/route.ts",
};
test("cron auth and provider messaging environment gates independently fail closed",()=>{
  const p=load(cronPath,{},env());assert.equal(p.cronAuthorized(req()),true);
  assert.equal(p.cronAuthorized(req("wrong")),false);
  assert.equal(load(cronPath,{},env({CRON_SECRET:""})).cronAuthorized(req()),false);
  for(const e of [{VERCEL_ENV:"preview"},{VERCEL_ENV:"development"},{VERCEL_ENV:undefined},{RINGER_DEPLOYMENT_ENV:"sandbox"}])
    assert.equal(load(cronPath,{},env(e)).cronProductionMessagingAllowed(),false);
  assert.equal(p.cronProductionMessagingAllowed(),true);
});
function outboxHarness(extra={},fail=false){
  let calls=0,checks=0;
  const {GET}=load(routes.outbox,{"next/server":response,"@/lib/cron":load(cronPath,{},env(extra)),
    "@/lib/notification-outbox":{processNotificationOutbox:async()=>{calls++;if(fail)throw Error();return {accepted:1}}},
    "@/lib/notification-check":{checkAlertChannel:async()=>{checks++}}},env(extra));
  return {run:(request=req())=>GET(request),count:()=>[calls,checks]};
}
test("outbox cron never claims or emails in preview, local or sandbox-tagged production",async()=>{
  for(const extra of [{VERCEL_ENV:"preview"},{VERCEL_ENV:"development"},{VERCEL_ENV:undefined},{RINGER_DEPLOYMENT_ENV:"sandbox"}]){
    const h=outboxHarness(extra);assert.equal((await h.run()).body.skipped,"non_production");
    assert.deepEqual(h.count(),[0,0]);
  }
  const h=outboxHarness();assert.equal((await h.run(req("wrong"))).status,401);assert.deepEqual(h.count(),[0,0]);
});
test("authorized production outbox performs normal work and propagates failure",async()=>{
  const h=outboxHarness();assert.equal((await h.run()).body.accepted,1);assert.deepEqual(h.count(),[1,1]);
  const f=outboxHarness({},true);assert.equal((await f.run()).status,503);assert.deepEqual(f.count(),[1,0]);
});

const calendar=load("src/lib/voice/calendar.ts");
const job={id:"job-a",company_id:"shop-a",scheduled_start:"2026-12-26T15:00:00Z",address:"Fixture",
  customer:{company_id:"shop-a",name:"Fixture",phone:"+14165550101"}};
const shop={id:"shop-a",name:"Shop",plan:"pro",timezone:"America/Toronto",is_demo:false,
  text_reminders:true,subscription_status:"active"};
function remindersHarness(o={}){
  let queried=[],sends=[],dbCalls=0;
  const data={jobs:o.jobs??[job],companies:o.companies??[shop]};
  const db={from(table){const filters={};return {
    select(fields,opts){this.fields=fields;this.options=opts;return this},
    eq(k,v){filters[k]=v;return this},gte(k,v){filters[k+":gte"]=v;return this},
    lt(k,v){filters[k+":lt"]=v;return this},limit(n){filters.limit=n;return this},in(k,v){filters[k]=v;return this},
    then(resolve,reject){try{queried.push({table,filters,options:this.options});resolve({data:data[table],
      count:data[table].length+(o.partial===table?1:0),error:o.lookupError===table?Error():null})}catch(e){reject(e)}}
  }}};
  class FixedDate extends Date{constructor(...a){super(...(a.length?a:["2026-12-25T17:05:00Z"]))}}
  const e=env(o.environment??{});
  const {GET}=load(routes.reminders,{"next/server":response,"@/lib/cron":load(cronPath,{},e),
    "@/lib/supabase/admin":{supabaseAdmin:()=>{dbCalls++;return db}},"@/lib/voice/calendar":calendar,
    "@/lib/plans":{getPlan:p=>({features:{customerTexts:p!=="starter"}}),isServiceActive:s=>s==="active"},
    "@/lib/notify":{smsConfigured:()=>o.configured!==false},"@/lib/customer-texts":{
      sendCustomerText:async(...a)=>{sends.push(a);if(o.senderError)throw Error();return o.accepted!==false}
    }},e,FixedDate);
  return {run:(request=req())=>GET(request),queried,sends,dbCalls:()=>dbCalls};
}
test("reminder cron avoids database and provider work for invalid auth, disabled SMS or nonproduction",async()=>{
  for(const [o,request,status] of [[{},req("wrong"),401],[{configured:false},req(),503],
    [{environment:{VERCEL_ENV:"preview"}},req(),200],[{environment:{RINGER_DEPLOYMENT_ENV:"sandbox"}},req(),200]]){
    const h=remindersHarness(o);assert.equal((await h.run(request)).status,status);
    assert.equal(h.dbCalls(),0);assert.equal(h.sends.length,0);
  }
});
test("reminders refuse partial schedule or shop lists before sending",async()=>{
  for(const table of ["jobs","companies"]){for(const option of ["partial","lookupError"]){
    const h=remindersHarness({[option]:table});assert.equal((await h.run()).status,503);assert.equal(h.sends.length,0);
  }}
  const empty=remindersHarness({companies:[]});assert.equal((await empty.run()).status,503);assert.equal(empty.sends.length,0);
});
test("reminders enforce tenant match, local tomorrow, active plans and opted-in settings",async()=>{
  const invalidCases=[
    [{...job,customer:{...job.customer,company_id:"other"}},shop,503],
    [{...job,scheduled_start:"2026-12-27T15:00:00Z"},shop,200],
    [job,{...shop,is_demo:true},200],
    [job,{...shop,text_reminders:false},200],
    [job,{...shop,plan:"starter"},200],
    [job,{...shop,subscription_status:"canceled"},200],
  ];
  for(const [j,c,status] of invalidCases){
    const h=remindersHarness({jobs:[j],companies:[c]});assert.equal((await h.run()).status,status);assert.equal(h.sends.length,0);
  }
});
test("reminders report acceptance honestly, and false is not confirmed delivery",async()=>{
  for(const accepted of [true,false]){
    const h=remindersHarness({accepted});const r=await h.run();assert.equal(r.status,200);
    assert.equal(r.body.accepted,accepted?1:0);assert.equal(r.body.notConfirmed,accepted?0:1);
    assert.equal(h.sends[0][0].id,"shop-a");assert.equal(h.sends[0][2].id,"job-a");
    assert.deepEqual(h.queried[1].filters.id,["shop-a"]);assert.equal(h.queried[0].options.count,"exact");
  }
  const h=remindersHarness({senderError:true});assert.equal((await h.run()).status,503);
});
