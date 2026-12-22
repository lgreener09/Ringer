const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { stripTypeScriptTypes } = require("node:module");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const redirect = url => { throw new Error(url); };
function component(path, deps = {}) {
  const source = fs.readFileSync("src/app/" + path + ".tsx","utf8");
  const js = ts.transpileModule(source, {compilerOptions:{
    target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out = {};
  Function("require","exports",js)(key => key==="react/jsx-runtime" ? require(key) : deps[key] ?? {},out);
  return out.default;
}
const server = fs.readFileSync("src/lib/supabase/server.ts","utf8");
function access(member, shop) {
  const db = {
    auth:{getUser:async()=>({data:{user:{id:"user"}}})},
    from(table) {
      const query = {select(){return this},eq(){return this},order(){return this},limit(){return this},
        async maybeSingle(){assert.equal(table,"company_members");if(member instanceof Error) throw member;return member},
        async single(){assert.equal(table,"companies");if(shop instanceof Error) throw shop;return shop}};
      return query;
    }
  };
  const src = stripTypeScriptTypes(server.slice(server.indexOf("export async function requireCompany"))).replace("export ","");
  return Function("supabaseServer","redirect",src+"\nreturn requireCompany")(async()=>db,redirect)();
}
const member = {data:{company_id:"shop",role:"owner"}};
test("only a confirmed empty membership starts setup",async()=>{
  await assert.rejects(access({data:null,error:null}), /\/onboarding$/);
  for(const result of [{error:{message:"private"},data:null},new Error("offline"),{}, {data:{}}]) {
    await assert.rejects(access(result), /shop-unavailable/);
  }
  assert.equal((await access(member,{data:{id:"shop"}})).company.id,"shop");
});
test("shop outages and mismatched responses never start another setup",async()=>{
  for(const result of [{error:true},{data:null},{data:{id:"different"}},new Error("offline")]) {
    await assert.rejects(access(member,result), /shop-unavailable/);
  }
});

test("ambiguous setup checks the exact submitted slug without repeating the write",async()=>{
  const src = fs.readFileSync("src/app/onboarding/page.tsx","utf8").split("export default async function")[0];
  const form = new FormData();
  for(const [k,v] of Object.entries({name:"Fixture Shop",phone:"+14165550123",terms:"on",request:"b".repeat(32)})) form.set(k,v);
  for(const recovered of ["shop",null,"   ",42,"wrong-slug","wrong-name","wrong-trade","wrong-phone","stale-terms"]) {
    let writes=0, slug;
    const db = {async rpc(){writes++;throw Error("connection lost")},from(){return this},select(){return this},
      eq(key,value){slug=[key,value];return this},async maybeSingle(){return {data:recovered?{id:recovered,
        slug:recovered==="wrong-slug"?"other":slug[1],name:recovered==="wrong-name"?"Other":"Fixture Shop",
        trade_pack:recovered==="wrong-trade"?"other":"plumbing",
        owner_phone:recovered==="wrong-phone"?"+14165550124":"+14165550123",
        terms_version:recovered==="stale-terms"?"v0":"v1"}:null}}};
    const create = Function("listTradePacks","phoneKey","redirect","supabaseServer","TERMS_VERSION",
      stripTypeScriptTypes(src).replace(/^import .*$/gm,"")+"\nreturn createCompany")(
      ()=>[{id:"plumbing"}],phone=>phone,redirect,async()=>db,"v1");
    await assert.rejects(create(form),recovered==="shop"?/welcome=1/:/setup-unconfirmed/);
    assert.equal(writes,1);
    assert.deepEqual(slug,["slug","fixture-shop-"+"b".repeat(16)]);
  }
});

test("recovery pages expose a dashboard check without a create button",async()=>{
  const Page=component("onboarding/page");
  for(const error of ["setup-unconfirmed","shop-unavailable",["untrusted","setup-unconfirmed"],["shop-unavailable","other"]]) {
    const html=renderToStaticMarkup(await Page({searchParams:Promise.resolve({error})}));
    assert.match(html,/role="alert"/);
    assert.match(html,/href="\/dashboard"/);
    assert.doesNotMatch(html,/<form|Create my front desk/);
  }
});

test("navigation preserves healthy counts and page content during partial outages",async()=>{
  const placeholder=()=>null;
  for (const mask of [0,1,2,3]) {
    let counts;
    const Layout=component("dashboard/layout",{
      "@/lib/dashboard/data":{
        getCtx:async()=>({company:{name:"Shop",terms_version:"v1"}}),
        listJobs:async()=>{if(mask&1)throw Error("private");return [{status:"new"}]},
        listThreads:async()=>{if(mask&2)throw Error("private");return [{},{}]}
      },
      "@/lib/terms":{TERMS_VERSION:"v1"}, "@/lib/plans":{getPlan:()=>({name:"Fixture"}),isServiceActive:()=>true},
      "next/link":{default:placeholder},"./Nav":{default:props=>{counts=props;return null}},
      "@/components/Logo":{Logo:placeholder},"./ui":{Icon:placeholder}
    });
    const html=renderToStaticMarkup(await Layout({children:React.createElement("p",null,"Page available")}));
    assert.equal(counts.callbacks,mask&1?0:1);
    assert.equal(counts.emails,mask&2?0:2);
    assert.equal(html.includes("Reload overview"),!!mask);
    assert.match(html,/Page available/);
    assert.doesNotMatch(html,/private/);
  }
});

test("onboarding keeps validation visible before fields and never echoes an arbitrary URL message",async()=>{
  const Page=component("onboarding/page",{
    "node:crypto":require("node:crypto"),"@/lib/trade-packs":{listTradePacks:()=>[]}
  });
  for(const error of ["Enter a valid 10-digit mobile number","untrusted".repeat(200)]){
    const html=renderToStaticMarkup(await Page({searchParams:Promise.resolve({error})}));
    assert.ok(html.indexOf('role="alert"')>=0 && html.indexOf('role="alert"')<html.indexOf('id="name"'));
    assert.match(html,error.startsWith("Enter")?/10-digit/:/Check your setup details/);
    assert.doesNotMatch(html,/untrusted/);
  }
});

test("a failed setup client opens recovery without exposing the provider error",async()=>{
  const src=fs.readFileSync("src/app/onboarding/page.tsx","utf8").split("export default async function")[0];
  const form=new FormData();
  for(const [key,value] of Object.entries({name:"Fixture",request:"a".repeat(32),phone:"+14165550123",terms:"on"})) form.set(key,value);
  const create=Function("listTradePacks","phoneKey","redirect","supabaseServer",
    stripTypeScriptTypes(src).replace(/^import .*$/gm,"")+"\nreturn createCompany")(
    ()=>[{id:"plumbing"}],phone=>phone,redirect,async()=>{throw Error("private")});
  await assert.rejects(create(form),e=>e.message==="/onboarding?error=shop-unavailable");
});

function setupFixture(response) {
  const source=file=>stripTypeScriptTypes(fs.readFileSync("src/lib/"+file+".ts","utf8"))
    .replace(/^import .*$/gm,"").replace(/export /g,"");
  const getPlan=Function(source("plans")+"\nreturn getPlan")();
  const requests=[];
  const db={from(table){requests.push(table);return this},select(fields,opts){requests.push([fields,opts]);return this},
    eq(k,v){requests.push([k,v]);if(response instanceof Error)throw response;return response}};
  const {setupSteps,emailSetup}=Function("getPlan","supabaseServer",source("dashboard/data")+
    "\nreturn {setupSteps,emailSetup}")(getPlan,async()=>db);
  const company={id:"fixture",plan:"pro",ai_phone_number:"+14165550142",business_hours:{mon:["08:00","17:00"]}};
  return {requests,setupSteps,emailSetup,company};
}
test("starter setup skips unavailable email and crew features without an extra query",async()=>{
  const {company,setupSteps,emailSetup,requests}=setupFixture();
  company.plan="starter";
  const email=await emailSetup({company});
  assert.deepEqual(requests,[]);
  const steps=setupSteps(company,[],[],email);
  assert.equal(steps.length,5);
  assert.ok(!steps.some(s=>/crew|email/i.test(s.label)));
});
test("a partial call record does not verify forwarding and a missing number keeps the setup step open",()=>{
  const {company,setupSteps}=setupFixture();
  const report=(calls)=>setupSteps(company,calls,[],false).find(s=>s.label==="Receive a call report");
  assert.equal(report([{job_id:"job"}]).done,false);
  assert.equal(report([{duration_seconds:30}]).done,true);
  assert.equal(report([{ended_reason:"customer-ended-call"}]).done,true);
  company.ai_phone_number=" ";
  assert.equal(report([{duration_seconds:30}]).done,false);
  assert.equal(report([]).href,"/dashboard/settings#phone");
});
test("email setup uses scoped history even after the reply queue clears and distinguishes outages",async()=>{
  for(const [response,expected] of [[{count:1},true],[{count:0},false],[{count:null},null],
      [{count:1,error:true},null],[new Error("offline"),null]]){
    const {company,setupSteps,emailSetup,requests}=setupFixture(response);
    const email=await emailSetup({company});
    assert.equal(email,expected);
    assert.deepEqual(requests,["email_threads",["id",{count:"exact",head:true}],["company_id","fixture"]]);
    const step=setupSteps(company,[],[],email).find(s=>/email/i.test(s.label));
    assert.equal(step.done,expected===true);
    assert.equal(step.label.includes("unavailable"),expected===null);
  }
});
test("inactive crew, blank shop details and reversed hours keep setup open",()=>{
  const {company,setupSteps}=setupFixture();
  company.services_offered=" ";
  company.business_hours.mon=["17:00","08:00"];
  const steps=setupSteps(company,[],[{active:false}],false);
  assert.deepEqual(steps.slice(0,3).map(s=>s.done),[false,false,false]);
  company.services_offered="Plumbing";
  company.business_hours.mon=["08:00","17:00"];
  assert.ok(setupSteps(company,[],[{active:true}],true).slice(0,3).every(s=>s.done));
});

function overviewFixture(failures=[],mixed=[]) {
  const src=stripTypeScriptTypes(fs.readFileSync("src/lib/dashboard/data.ts","utf8"))
    .replace(/^import .*$/gm,"").replace(/export /g,"");
  const ctx={company:{id:"fixture",timezone:"America/Toronto",plan:"pro",ai_phone_number:"+14165550142"}};
  const trace=[];
  const db={from(table){
    const request={table,filters:[]};trace.push(request);
    return {
      select(fields,opts){request.fields=fields;if(opts?.head)this.count=1;return this},
      eq(key,value){request.filters.push([key,value]);return this},
      in(key,values){request.statuses=values;return this},
      order(){return this},limit(){return this},gte(){return this},lt(){return this},
      async throwOnError(){
        if(failures.includes(table) || (table==="jobs" && failures.includes(request.statuses.includes("new") ?
          "open" : request.statuses.includes("done") ? "history" : "today")))throw Error("private failure");
        const row={company_id:"fixture",id:"demo",created_at:new Date().toISOString()};
        if(mixed.includes(table))return {data:[row,{...row,company_id:"other"}]};
        if(table==="jobs")return {data:request.statuses.includes("new")?
          [{...row,status:"new",urgency:"emergency",scheduled_start:null}]:[]};
        if(table==="workers")return {data:[{...row,active:true}]};
        if(table==="calls")return {data:[{...row,duration_seconds:30}]};
        return {data:[]};
      }
    };
  }};
  const deps={...require("date-fns-tz"),getPlan:()=>({features:{email:true,jobCardsToCrew:true}}),
    supabaseServer:async()=>db,usageSummary:async()=>{if(failures.includes("usage"))throw Error("private failure");return {used:5,included:20,percent:25}},isAfterHours:()=>false};
  const api=Function(...Object.keys(deps),src+"\nreturn {getOverview,todayRange,listCalls,listWorkers,listThreads,listJobs}")(...Object.values(deps));
  return {api,ctx,trace};
}

test("Toronto dashboard uses both local midnights across DST and year rollover",()=>{
  const {api}=overviewFixture();
  for(const [instant,start,end] of [
    ["2027-01-01T03:59Z","2026-12-31T05:00Z","2027-01-01T05:00Z"],
    ["2027-01-01T05:00Z","2027-01-01T05:00Z","2027-01-02T05:00Z"],
    ["2027-03-14T12:00Z","2027-03-14T05:00Z","2027-03-15T04:00Z"],
    ["2027-11-07T06:30Z","2027-11-07T04:00Z","2027-11-08T05:00Z"]
  ])assert.deepEqual(api.todayRange("America/Toronto",new Date(instant)).map(Number),[Date.parse(start),Date.parse(end)]);
});

test("shop-scoped dashboard lists reject mixed results before displaying any row",async()=>{
  const {api,ctx,trace}=overviewFixture([],["calls","workers","email_threads","jobs"]);
  for(const [name,arg] of [["listCalls","all"],["listWorkers",false],["listThreads","attention"],["listJobs","today"]]){
    await assert.rejects(api[name](ctx,arg),/Could not verify/);
    const req=trace.at(-1);
    assert.deepEqual(req.filters[0],["company_id","fixture"]);
    assert.ok(req.fields==="*" || req.fields.includes("company_id"));
  }
});

test("dashboard retains open emergencies and callbacks through independent data outages",async()=>{
  for(let mask=0;mask<8;mask++){
    const {api,ctx}=overviewFixture(["calls","workers","email_threads"].filter((_,i)=>mask&(1<<i)));
    const o=await api.getOverview(ctx);
    assert.equal(o.openEmergencies,1);
    assert.equal(o.needsCallback.length,1);
    assert.equal(o.callsToday,mask&1?null:1);
    assert.equal(o.week.calls,mask&1?null:1);
    assert.equal(o.week.afterHours,mask&1?null:0);
    assert.deepEqual(o.emailsNeedingReply,mask&4?null:[]);
    assert.equal(o.setup.some(x=>x.label.startsWith("Crew status unavailable")),!!(mask&2));
    assert.equal(o.setup.some(x=>x.label.startsWith("Call status unavailable")),!!(mask&1));
  }
  const {api,ctx}=overviewFixture(["jobs"]);
  await assert.rejects(api.getOverview(ctx),/private failure/);
});

test("overview renders recovery links instead of a false empty inbox during outages",async()=>{
  const {api,ctx}=overviewFixture(["calls","workers","email_threads","usage"]);
  const o=await api.getOverview(ctx);
  const blank=()=>null;
  const Page=component("dashboard/page",{
    "next/link":{default:"a"},"./call-review":{CallReview:blank},"@/lib/notify":{smsConfigured:()=>true},
    "@/lib/dashboard/data":{getCtx:async()=>ctx,getOverview:async()=>o,emergencyDeliveryChecks:async()=>[]},
    "@/lib/trade-packs":{getTradePack:()=>({})},
    "./ui":{Empty:({title})=>title,PageHead:blank,JobItem:()=>"Visible callback",ThreadItem:blank,Icon:blank}
  });
  const html=renderToStaticMarkup(await Page());
  assert.match(html,/Visible callback/);
  assert.match(html,/Usage unavailable/);
  assert.doesNotMatch(html,/class="meter"/);
  assert.match(html,/Call counts unavailable/);
  assert.match(html,/Email replies unavailable/);
  assert.match(html,/1 open emergency/);
  assert.doesNotMatch(html,/No pending replies|private failure/);
});

test("setup readiness rejects malformed hours, line, report and crew evidence",()=>{
  const {company,setupSteps}=setupFixture();
  company.business_hours={holiday:["08:00","17:00"],mon:["08:00","17:00","extra"]};
  company.ai_phone_number="pending";
  const steps=setupSteps(company,[{duration_seconds:30}],[{active:"false"}],false);
  assert.deepEqual(steps.slice(0,5).map(s=>s.done),[false,false,false,false,false]);
  company.ai_phone_number="+14165550142";
  assert.equal(setupSteps(company,[{duration_seconds:Infinity}],[],false)[4].done,false);
});

test("one valid day cannot mask other malformed business hours",()=>{
  const {company,setupSteps}=setupFixture();
  const ready=()=>setupSteps(company,[],[],false)[0].done;
  company.business_hours.tue=null;
  assert.equal(ready(),true);
  company.business_hours.tue=["17:00","08:00"];
  assert.equal(ready(),false);
  company.business_hours.tue=["08:30","16:30"];
  assert.equal(ready(),true);
  company.business_hours={mon:null};
  assert.equal(ready(),false);
});

test("customer history validates each shop and customer and sorts by absolute time",async()=>{
  const source=stripTypeScriptTypes(fs.readFileSync("src/lib/dashboard/data.ts","utf8"))
    .replace(/^import .*$/gm,"").replace(/export /g,"");
  const visit={company_id:"shop",customer_id:"one",created_at:"2027-01-01T23:30:00-05:00"};
  const customer={id:"one",company_id:"shop",jobs:[visit,{...visit,created_at:"2027-01-02T01:00:00Z"}]};
  const read=async row=>{
    const db={from(){return this},select(){return this},eq(k,v){assert.equal(k,"company_id");assert.equal(v,"shop");return this},
      limit(){return this},order(){return this},throwOnError(){return {data:[row]}}};
    const list=Function("supabaseServer",source+"\nreturn listCustomers")(async()=>db);
    return list({company:{id:"shop"}});
  };
  const [result]=await read(customer);
  assert.equal(result.last_job_at,visit.created_at);
  assert.equal(result.job_count,2);
  for(const patch of [{company_id:"other"},{jobs:null},{jobs:[{...visit,company_id:"other"}]},
      {jobs:[{...visit,customer_id:"two"}]},{jobs:[{...visit,created_at:"invalid"}]}])
    await assert.rejects(read({...customer,...patch}),/Could not verify/);
});

test("call history errors preserve independent review and the selected filter",async()=>{
  const Page=component("dashboard/calls/page",{
    "@/lib/dashboard/data":{getCtx:async()=>({company:{id:"fixture"}}),listCalls:async()=>{throw Error("private")}},
    "../call-review":{CallReview:({company})=>"Flagged for "+company},
    "../ui":{PageHead:()=>null,Tabs:()=>null,Empty:()=>"empty state"}
  });
  for(const tab of ["jobs","messages","untrusted"]){
    const markup=renderToStaticMarkup(await Page({searchParams:Promise.resolve({tab})}));
    assert.match(markup,/Flagged for fixture/);
    assert.match(markup,/role="alert"/);
    assert.ok(markup.includes('/dashboard/calls?tab='+(tab==="untrusted"?"all":tab)));
    assert.doesNotMatch(markup,/empty state|private|untrusted/);
  }
});

test("overview outages keep independent emergency warnings and call review visible",async()=>{
  for(const failed of [false,true]){
    const Page=component("dashboard/page",{
      "next/link":{default:"a"},"./call-review":{CallReview:()=>"Call review available"},
      "@/lib/notify":{smsConfigured:()=>false},"./ui":{PageHead:()=>null},
      "@/lib/dashboard/data":{
        getCtx:async()=>({company:{id:"fixture",timezone:"America/Toronto"}}),
        getOverview:async()=>{throw Error("private job details")},
        emergencyDeliveryChecks:async()=>{if(failed)throw Error("private SMS details");return ["fixture-job"]}
      }
    });
    const html=renderToStaticMarkup(await Page());
    assert.match(html,/Job counts unavailable/);
    assert.match(html,/Call review available/);
    assert.match(html,/Texting is off/);
    assert.match(html,failed?/SMS tracking unavailable/:/dashboard\/jobs\/fixture-job/);
    assert.match(html,/jobs\?tab=open/);
    assert.doesNotMatch(html,/private|0 open emergencies/);
  }
});

test("jobs outage preserves the tab and encoded search without showing a false empty state",async()=>{
  const requests=[];
  const blank=()=>null;
  const Page=component("dashboard/jobs/page",{
    "next/link":{default:"a"},
    "@/lib/dashboard/data":{getCtx:async()=>({company:{}}),listJobs:async(_,tab,q)=>{
      requests.push([tab,q]);throw Error("internal failure")
    }},
    "@/lib/trade-packs":{getTradePack:()=>({})},
    "../ui":{Empty:()=>"empty state",Icon:blank,PageHead:blank,Tabs:blank}
  });
  const render=async params=>renderToStaticMarkup(await Page({searchParams:Promise.resolve(params)}));
  const html=await render({tab:"today",q:"tap & drain"});
  assert.match(html,/Jobs unavailable/);
  assert.match(html,/today&amp;q=tap%20%26%20drain/);
  assert.doesNotMatch(html,/internal failure|empty state/);
  for(const sp of [{tab:["today","done"]},{q:["one","two"]}]){
    const view=await render(sp);
    assert.match(view,/Reset filters/);
    assert.doesNotMatch(view,/empty state/);
  }
  assert.deepEqual(requests,[["today","tap & drain"]]);
});

test("emergency contact setup follows dispatch priority and rejects the shop's AI line",()=>{
  const {company,setupSteps}=setupFixture();
  const step=(oncall_phone,owner_phone)=>setupSteps({...company,oncall_phone,owner_phone},[],[],false)
    .find(s=>s.label==="Add an emergency contact number");
  const owner="+14165550143";
  assert.equal(step(null,null).done,false);
  assert.equal(step("  ",owner).done,true);
  assert.equal(step("",null).href,"/dashboard/settings#owner");
  assert.equal(step("bad",owner).done,false);
  assert.equal(step("bad",owner).href,"/dashboard/settings#oncall");
  assert.equal(step(company.ai_phone_number,owner).done,false);
  assert.equal(step(" +14165550144 ",null).done,true);
});

test("onboarding routes session outages to recovery and signed-out users to login before membership lookup",async()=>{
  const src=stripTypeScriptTypes(server.slice(server.indexOf("export async function requireCompany"))).replace("export ","");
  const check=Function("supabaseServer","redirect",src+"\nreturn requireCompany");
  await assert.rejects(check(async()=>{throw Error("private")},redirect)(),/shop-unavailable/);
  for(const [response,route] of [
    [Error("private"),/shop-unavailable/],[{},/shop-unavailable/],
    [{data:{user:{id:" "}}},/shop-unavailable/],
    [{data:{user:null},error:{status:503}},/shop-unavailable/],
    [{data:{user:null}},/login/],[{error:{name:"AuthSessionMissingError"}},/login/],
    [{error:{status:401}},/login/]
  ]){
    let reads=0;
    const db={auth:{async getUser(){if(response instanceof Error)throw response;return response}},
      from(){reads++;throw Error("unexpected query")}};
    await assert.rejects(check(async()=>db,redirect)(),route);
    assert.equal(reads,0);
  }
  for(const company_id of [" "," shop",42])
    await assert.rejects(access({data:{company_id}},{data:{id:company_id}}),/shop-unavailable/);
});

test("schedule and history outages preserve open emergencies and show independent mobile recovery actions",async()=>{
  for(const failures of [["today"],["history"],["today","history"]]){
    const {api,ctx}=overviewFixture(failures);
    const o=await api.getOverview(ctx);
    const history=failures.includes("history"), today=failures.includes("today");
    assert.equal(o.jobsBookedToday,history?null:1);
    assert.equal(o.week.emergencies,history?null:1);
    assert.equal(o.week.booked,history?null:0);
    assert.deepEqual(o.todaysJobs,today?null:[]);
    const blank=()=>null;
    const Page=component("dashboard/page",{
      "next/link":{default:"a"},"./call-review":{CallReview:blank},"@/lib/notify":{smsConfigured:()=>true},
      "@/lib/dashboard/data":{getCtx:async()=>ctx,getOverview:async()=>o,emergencyDeliveryChecks:async()=>[]},
      "@/lib/trade-packs":{getTradePack:()=>({})},
      "./ui":{Empty:({title})=>title,PageHead:blank,JobItem:()=>"Visible callback",ThreadItem:blank,Icon:blank}
    });
    const html=renderToStaticMarkup(await Page());
    assert.match(html,/Visible callback/);
    assert.match(html,/1 open emergency/);
    assert.equal(html.includes("Nothing booked today"),!today);
    assert.equal(html.includes("Schedule unavailable"),today);
    assert.equal(html.includes("Job history unavailable"),history);
    assert.equal(html.includes("Reload overview"),history);
    assert.match(html,/min-height:44px/);
    assert.doesNotMatch(html,/private failure|Job counts unavailable/);
  }
});
