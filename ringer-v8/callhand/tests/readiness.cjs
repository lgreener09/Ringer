// Offline checks. No credentials, network, paid calls, messages or charges.
const test = require("node:test");
const assert = require("node:assert/strict");
const { stripTypeScriptTypes } = require("node:module");
const { readFileSync } = require("node:fs");

function load(path, names, deps = {}) {
  const js = stripTypeScriptTypes(readFileSync("src/" + path + ".ts", "utf8"))
    .replace(/^import .*$/gm, "").replace(/export /g, "");
  return Function(...Object.keys(deps), js + "\nreturn {" + names + "}")( ...Object.values(deps));
}
const {shopPhone} = load("lib/shop-phone","shopPhone");
const {shopCalendar} = load("lib/voice/calendar","shopCalendar");
const {returningTool, returningInstructions} = load("lib/voice/returning","returningTool,returningInstructions");
const company = {id:"test",name:"Test Plumbing",timezone:"America/Toronto",is_demo:true,oncall_phone:"+14165550111"};
const phone = "+14165550123";
const slot = "2026-12-21T16:00:00.000Z";
const helpers = {
  getPlan:()=>({features:{booking:true,liveTransfer:true,customerTexts:true},maxWorkers:3}),
  getTradePack:()=>({label:"Plumbing"}), getJobType:()=>({duration_minutes:90}),
  packToPrompt:()=>"", profileToPrompt:()=>"", envOr:(_,fallback)=>fallback,
  shopCalendar,returningTool,returningInstructions
};
const {buildAssistant,validCallerId} = load("lib/voice/assistant","buildAssistant,validCallerId",helpers);

test("mobile numbers share a single format across setup, settings and crew",()=>{
  for(const value of ["416-555-0123","(416) 555 0123","1 416 555 0123",phone]) assert.equal(shopPhone(value),phone);
  for(const value of ["1231231233","416-555","..........","++14165550123","4165550123 ext 5","4160550123"])
    assert.equal(shopPhone(value),"");
});

test("demo recognizes a callback number without enabling a real transfer",()=>{
  const bot=buildAssistant(company,{callerNumber:phone});
  assert.match(bot.firstMessage,/AI receptionist.*recorded/);
  assert.equal(bot.endCallFunctionEnabled,false);
  assert.ok(bot.model.tools.some(t=>t.function?.name==="manage_visit"));
  assert.ok(!bot.model.tools.some(t=>t.type==="transferCall"));
  assert.match(bot.model.messages[0].content,/0 1 2 3/);
  assert.ok(!bot.model.messages[0].content.includes(phone));
});

test("anonymous callers cannot manage visits and throttled calls cannot offer slots",()=>{
  for(const opts of [{},{callerNumber:"anonymous"},{callerNumber:phone,throttled:true}]){
    const tools=buildAssistant(company,opts).model.tools.map(t=>t.function?.name);
    assert.ok(!tools.includes("manage_visit"));
    if(opts.throttled) assert.ok(!tools.includes("check_availability"));
  }
});

function voice(free=true) {
  const jobs=[],messages=[];
  const {runTool}=load("app/api/voice/vapi/route","runTool",{
    ...helpers,validCallerId,voiceSlotAvailable:async()=>free,
    createJobFromIntake:async(_,job)=>{jobs.push(job);return {jobId:"j",start:job.slotStart}},
    phoneKey:n=>n,bookingCode:()=>"01234567",formatLocal:()=>"Monday at 11 AM",
    sendOwnerSummary:async(...m)=>messages.push(m)
  });
  const call=(changes={},name="book_job")=>runTool(company,name,{
    callback_number:"caller_id",urgency:"routine",customer_name:"Alex Test",
    address:"121 Main Street, Toronto",slot_start:slot,job_type:"fixture_repair",...changes
  },{customer:{number:phone}});
  return {call,jobs,messages};
}
test("routine call pauses for missing details and only confirms the saved slot",async()=>{
  const {call,jobs}=voice();
  for(const missing of [{address:" "},{customer_name:""},{callback_number:"416"},{urgency:"other"}]){
    assert.match(await call(missing),/No job saved/);
  }
  assert.equal(jobs.length,0);
  assert.match(await call(),/Monday at 11 AM.*0 1 2 3 4 5 6 7/);
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].customerPhone,phone);
});
test("a busy slot never produces a job or a spoken confirmation",async()=>{
  const {call,jobs}=voice(false);
  assert.match(await call(),/unavailable.*No job saved/);
  assert.equal(jobs.length,0);
});
test("demo emergency strips the appointment and never promises dispatch",async()=>{
  const {call,jobs,messages}=voice();
  assert.match(await call({urgency:"emergency",address:"",callback_number:""}),/No crew is being sent/);
  assert.equal(jobs[0].slotStart,null);
  await call({},"unknown");
  assert.equal(messages.length,0);
});

function dashboard(result={data:{id:"saved"}}){
  const writes=[],messages=[];
  const query={
    select(){return this},eq(){return this},single(){return result},maybeSingle(){return result},
    update(data){writes.push(data);return this}
  };
  const actions=load("app/dashboard/actions","saveSettings,setWorkerActive,assignWorker",{
    ...helpers,shopPhone,getCtx:async()=>({company}),blockInPreview:()=>{},revalidatePath:()=>{},
    supabaseServer:async()=>({from:()=>query}),sendJobCard:async()=>messages.push(1),
    isSafeUrl:s=>s.startsWith("https://"),redirect:url=>{throw Error(url)}
  });
  return {writes,messages,...actions};
}
test("a forged notify checkbox in a demo still skips crew SMS",async()=>{
  const d=dashboard({data:{id:"id",worker:{phone,active:true}}});
  await assert.rejects(d.assignWorker(new URLSearchParams({worker_id:"w",id:"j",notify:"on"})),/sms=demo/);
  assert.equal(d.messages.length,0);
  assert.equal(d.writes.length,1);
});
test("invalid mobile, review link or reversed hours never overwrite shop settings",async()=>{
  const d=dashboard();
  for(const input of [{owner_phone:"123"},{oncall_phone:"123"},{mon_on:"on",mon_open:"17:00",mon_close:"08:00"},{google_review_url:"http://example.test"}]){
    await assert.rejects(d.saveSettings(new URLSearchParams(input)),/settings\?error=/);
  }
  assert.equal(d.writes.length,0);
  await assert.rejects(d.saveSettings(new URLSearchParams({owner_phone:"416 555 0123",mon_on:"on",mon_open:"08:00",mon_close:"17:00"})),/saved=1/);
  assert.equal(d.writes[0].owner_phone,phone);
  assert.deepEqual(d.writes[0].business_hours.mon,["08:00","17:00"]);
});
test("failed and zero-row updates never show Saved",async()=>{
  for(const result of [{error:Error("failed")},{data:null}]){
    const d=dashboard(result);
    await assert.rejects(d.saveSettings(new URLSearchParams()),/settings\?error=/);
    await assert.rejects(d.setWorkerActive(new URLSearchParams({active:"false",id:"w"})),/crew\?error=/);
  }
});

test("no checkout for an existing subscription, invalid plan or failed customer link",async()=>{
  const run=async (fields,plan="pro")=>{
    const {POST}=load("app/api/billing/checkout/route","POST",{
      requireCompany:async()=>({role:"owner",company:{id:"shop",...fields}}),PLANS:{pro:{overagePerMinuteCad:0.3}},basePriceId:()=>"base",overagePriceId:()=>"meter",
      NextResponse:{json:(_,init)=>init.status},process:{env:{}},
      stripe:()=>({customers:{create:async()=>({id:"customer"})}}),
      supabaseAdmin:()=>({from(){return this},update(){return this},eq(){return this},is(){return this},select(){return this},maybeSingle:async()=>({data:null})})
    });
    return POST({formData:async()=>new URLSearchParams({plan}),url:"https://example.test"});
  };
  for(const subscription_status of ["active","past_due","trialing","paused"])
    assert.equal(await run({subscription_status,stripe_subscription_id:"s"}),409);
  assert.equal(await run({},"invalid"),400);
  assert.equal(await run({}),503);
});

test("onboarding validates before writing, normalizes the owner and hides database errors",async()=>{
  const source=readFileSync("src/app/onboarding/page.tsx","utf8");
  const body=source.slice(source.indexOf("function slugify"),source.indexOf("export default"));
  const writes=[];
  let error=null;
  const createCompany=Function("shopPhone","redirect","listTradePacks","supabaseServer","TERMS_VERSION",
    stripTypeScriptTypes(body)+"\nreturn createCompany")(shopPhone,url=>{throw Error(url)},
    ()=>[{id:"plumbing"}],async()=>({rpc:async(name,args)=>{writes.push([name,args]);return {error}}}),"test-version");
  const submit=fields=>createCompany(new URLSearchParams({name:"  Test Plumbing ",phone:"416 555 0123",terms:"on",...fields}));
  for(const fields of [{name:" "},{name:"a".repeat(101)},{phone:"123"},{trade:"unknown"},{terms:""}])
    await assert.rejects(submit(fields),/onboarding\?error=/);
  assert.equal(writes.length,0);
  await assert.rejects(submit({}),/dashboard\/settings\?welcome=1/);
  assert.equal(writes.length,1);
  const [rpc,args]=writes[0];
  assert.equal(rpc,"create_company");
  assert.equal(args.p_owner_phone,phone);
  assert.equal(args.p_name,"Test Plumbing");
  assert.equal(args.p_trade_pack,"plumbing");
  assert.equal(args.p_terms_version,"test-version");
  error={message:"internal error detail"};
  await assert.rejects(submit({}),e=>e.message.includes("Could not create")&&!e.message.includes(error.message));
});

function billingFixture(role="owner",customerId=null,sessionUrl="https://stripe.example/session",prices={}){
  const calls=[];
  const capture=(label,result)=>async args=>{calls.push([label,args]);return result};
  const mock={
    requireCompany:async()=>({role,userId:"user",company:{id:"shop",name:"Test Plumbing",subscription_status:"trialing",stripe_customer_id:customerId}}),
    PLANS:load("lib/plans","PLANS").PLANS,basePriceId:id=>"base-"+id,overagePriceId:id=>id==="starter"?null:"meter",...prices,
    process:{env:{NEXT_PUBLIC_APP_URL:"https://preview.example"}},
    NextResponse:{json:(_,init)=>init.status,redirect:(url,status)=>({url,status})},
    stripe:()=>({customers:{create:capture("create",{id:"new"})},
      checkout:{sessions:{create:capture("checkout",{url:sessionUrl})}},
      billingPortal:{sessions:{create:capture("portal",{url:sessionUrl})}}}),
    supabaseAdmin:()=>({from(){return this},update(args){calls.push(["link",args]);return this},
      eq(){return this},is(){return this},select(){return this},maybeSingle:async()=>({data:{id:"shop"}})})
  };
  const run=(route,plan="pro")=>load("app/api/billing/"+route+"/route","POST",mock)
    .POST({formData:async()=>new URLSearchParams({plan}),url:"https://other.example"});
  return {calls,run};
}

test("trial owner checkout links one customer, attaches shop and plan, and meters without quantity",async()=>{
  const {calls,run}=billingFixture();
  assert.deepEqual(await run("checkout"),{url:"https://stripe.example/session",status:303});
  assert.deepEqual(calls.map(c=>c[0]),["create","link","checkout"]);
  assert.equal(calls[1][1].stripe_customer_id,"new");
  const session=calls[2][1];
  assert.equal(session.customer,"new");
  assert.deepEqual(session.subscription_data.metadata,{company_id:"shop",plan:"pro"});
  assert.deepEqual(session.line_items,[{price:"base-pro",quantity:1},{price:"meter"}]);
  assert.equal(session.cancel_url,"https://preview.example/dashboard/billing");
  assert.equal(session.success_url,session.cancel_url+"?success=1");
});

test("checkout reuses a linked customer and handles a missing checkout URL",async()=>{
  const {calls,run}=billingFixture("owner","existing",null);
  assert.equal(await run("checkout","starter"),503);
  assert.equal(calls.length,1);
  assert.equal(calls[0][1].customer,"existing");
  assert.deepEqual(calls[0][1].line_items,[{price:"base-starter",quantity:1}]);
});

test("only owners can access checkout or the billing portal",async()=>{
  const {calls,run}=billingFixture("dispatcher","existing");
  for(const path of ["checkout","portal"]) assert.equal(await run(path),403);
  assert.equal(calls.length,0);
});

test("portal uses the linked customer or returns to billing without contacting Stripe",async()=>{
  const url="https://preview.example/dashboard/billing";
  const missing=billingFixture();
  assert.deepEqual(await missing.run("portal"),{url,status:303});
  assert.equal(missing.calls.length,0);
  const linked=billingFixture("owner","existing");
  assert.deepEqual(await linked.run("portal"),{url:"https://stripe.example/session",status:303});
  assert.deepEqual(linked.calls,[["portal",{customer:"existing",return_url:url}]]);
});

test("incomplete plan pricing stops checkout before customer creation",async()=>{
  for(const plan of ["pro","crew"]){
    for(const prices of [{overagePriceId:()=>null},{overagePriceId:()=>" "},{basePriceId:()=>{throw Error("missing configuration")}}]){
      const {calls,run}=billingFixture("owner",null,undefined,prices);
      assert.equal(await run("checkout",plan),503);
      assert.equal(calls.length,0);
    }
  }
});

test("overview prioritizes open emergencies and only asks email-enabled shops for email",async()=>{
  const source=readFileSync("src/lib/dashboard/data.ts","utf8");
  const body=source.slice(source.indexOf("export async function getOverview"),source.indexOf("/** Server actions call this first")).replace("export ","");
  const jobs=[{id:"callback",status:"new",urgency:"routine"},{id:"emergency",status:"dispatched",urgency:"emergency",scheduled_start:slot}];
  const deps={todayRange:()=>[new Date(0),new Date(1)],listJobs:(_,tab)=>tab==="open"?jobs:[],
    listCalls:()=>[],listThreads:()=>[],listWorkers:()=>[],getUsage:()=>({}),getPlan:load("lib/plans","getPlan").getPlan};
  const overview=Function(...Object.keys(deps),stripTypeScriptTypes(body)+"\nreturn getOverview")(...Object.values(deps));
  for(const plan of ["starter","pro","crew"]){
    const view=await overview({company:{...company,plan}});
    assert.equal(view.openEmergencies,1);
    assert.deepEqual(view.needsCallback.map(j=>j.id),["emergency","callback"]);
    assert.equal(view.setup.some(s=>s.href.endsWith("#email")),plan!=="starter");
  }
});

test("voice instructions leave room after a booking and preserve leading zeros",()=>{
  const prompt=buildAssistant(company,{callerNumber:phone}).model.messages[0].content;
  assert.match(prompt,/give the result in one sentence and pause/);
  assert.match(prompt,/wait for all eight digits, including leading zeros/);
  assert.match(prompt,/only the part in doubt/);
});

test("simulated Stripe checkout, renewal and cancellation sync the base plan and status",async()=>{
  const changes=[];
  const sub={id:"s",customer:"c",metadata:{company_id:"shop"},status:"active",
    items:{data:[{price:{id:"base"},current_period_start:1700000000},{price:{id:"meter"}}]}};
  let event={type:"checkout.session.completed",data:{object:{client_reference_id:"shop",subscription:"s"}}};
  const {POST}=load("app/api/stripe/webhook/route","POST",{
    stripe:()=>({webhooks:{constructEvent:()=>event},subscriptions:{retrieve:async id=>{assert.equal(id,"s");return sub}}}),
    env:()=>"fixture",NextResponse:{json:v=>v},planFromPriceId:id=>id==="base"?"pro":null,
    supabaseAdmin:()=>({from(){return this},update(p){changes.push(p);return this},
      eq(column,id){assert.equal(column,"id");assert.equal(id,"shop");return this},
      select(){return this},single:async()=>({data:{id:"shop"}})})
  });
  const send=()=>POST({headers:{get:()=>"fixture"},text:async()=>""});
  await send();
  assert.equal(changes[0].plan,"pro");
  assert.equal(changes[0].current_period_start,new Date(1700000000000).toISOString());
  for(const [type,status] of [["updated","past_due"],["updated","active"],["deleted","canceled"]]){
    event={type:"customer.subscription."+type,data:{object:{...sub,status}}};
    await send();
  }
  assert.deepEqual(changes.map(c=>c.subscription_status),["active","past_due","active","canceled"]);
});
