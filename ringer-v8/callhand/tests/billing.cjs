const test=require("node:test");
const assert=require("node:assert/strict");
const {stripTypeScriptTypes}=require("node:module");
const fs=require("node:fs");
function load(file,scope,name) {
 const body=stripTypeScriptTypes(fs.readFileSync("src/lib/"+file+".ts","utf8"))
   .replace(/^import .*$/gm,"").replace(/export /g,"");
 return Function(...Object.keys(scope),body+"\nreturn "+name)(...Object.values(scope));
}
const PLANS=load("plans",{},"PLANS");
const check=load("billing/catalog",{PLANS,process:{env:{VERCEL_ENV:"preview",STRIPE_METER_EVENT_NAME:"minutes"}},
 basePriceId:id=>id,overagePriceId:id=>id==="starter"?null:id+"-extra"},"checkCatalog");
const fixture=(price={},meter={})=>({
 prices:{retrieve:async id=>({currency:"cad",active:true,livemode:false,billing_scheme:"per_unit",
   unit_amount:{starter:7900,pro:24900,crew:49900,"pro-extra":30,"crew-extra":25}[id],
   recurring:{interval:"month",interval_count:1,usage_type:id.includes("extra")?"metered":"licensed",meter:"meter"},...price})},
 billing:{meters:{retrieve:async()=>({status:"active",livemode:false,event_name:"minutes",default_aggregation:{formula:"sum"},
 customer_mapping:{event_payload_key:"stripe_customer_id"},value_settings:{event_payload_key:"value"},...meter})}}
});
test("all CAD base prices and metered rates match the catalog",async()=>{
 for(const id of ["starter","pro","crew"])await check(fixture(),id);
 for(const patch of [{currency:"usd"},{unit_amount:24901},{active:false},{livemode:true},{transform_quantity:{divide_by:2}}])
   await assert.rejects(check(fixture(patch),"pro"));
 for(const patch of [{event_name:"other"},{status:"inactive"},{default_aggregation:{formula:"count"}}])
   await assert.rejects(check(fixture({},patch),"crew"));
});
test("overlapping usage retries keep a stable event and advance only the difference",async()=>{
 const submitted=[], saved=[];
 // Deliberately use a 500-minute synthetic threshold to exercise metered overage retries.
 const usage=load("usage",{getPlan:()=>({overagePerMinuteCad:0.30,includedMinutes:500}),
 addMonths:d=>new Date(d.getTime()+32*86400000),
 reportOverageMinutes:async(...args)=>{submitted.push(args);return submitted.length>1},
 supabaseAdmin:()=>({
   rpc:()=>({maybeSingle:async()=>({data:saved.length?{previous_total:4,next_total:7,event_time:200}:{previous_total:0,next_total:4,event_time:100}})}),
   from:()=>({select(){return this},eq(){return this},gte(){return this},order(){return this},
     range(a){return {data:Array.from({length:a===0?500:7},()=>({duration_seconds:60}))}},
     insert(){return {error:true}},update(p){saved.push(p.overage_minutes_reported);return this}})
 })},"afterCallUsage");
 const shop={id:"s",stripe_customer_id:"c",subscription_status:"active",current_period_start:new Date().toISOString()};
 await assert.rejects(usage(shop),/submission incomplete/);
 await usage(shop);
 assert.deepEqual(submitted[0],submitted[1]);assert.deepEqual(saved,[4,7]);
 assert.deepEqual(submitted.map(a=>a[1]),[4,4,3]);
});
test("sandbox setup rejects live keys, defaults to read-only and reuses the catalog",async()=>{
 const {configure,testKey}=require("../ops/stripe-sandbox.cjs");
 assert.throws(()=>testKey("sk_live_fixture"));assert.throws(()=>testKey(""));
 assert.equal(testKey("sk_test_fixture"),"sk_test_fixture");
 const meters=[],prices=[];
 const s={billing:{meters:{list:()=>meters,create:v=>{
   const m={...v,id:"m",status:"active",livemode:false};meters.push(m);return m;
 }}},prices:{list:({lookup_keys})=>({data:prices.filter(p=>lookup_keys.includes(p.lookup_key))}),
 create:v=>{const p={...v,id:v.lookup_key,active:true,livemode:false,recurring:{...v.recurring,interval_count:1}};prices.push(p);return p}}};
 await configure(s,PLANS);assert.equal(meters.length+prices.length,0);
 const first=await configure(s,PLANS,true);
 assert.deepEqual(await configure(s,PLANS,true),first);
 assert.equal(meters.length,1);assert.deepEqual(prices.map(p=>p.unit_amount),[7900,24900,30,49900,25]);
 prices[0].currency="usd";await assert.rejects(configure(s,PLANS,true),/mismatch/);
});

test("launch prices and allowances stay aligned with approved tiers",()=>{
 assert.deepEqual(Object.fromEntries(Object.entries(PLANS).map(([id,p])=>[id,{price:p.priceCad,minutes:p.includedMinutes,overage:p.overagePerMinuteCad}])),{
  starter:{price:79,minutes:150,overage:null},
  pro:{price:249,minutes:750,overage:0.30},
  crew:{price:499,minutes:1500,overage:0.25}
 });
 assert.equal(PLANS.crew.maxWorkers,null);
 assert.ok(PLANS.crew.bullets.some(s=>s.includes("1,500 minutes")));
 assert.ok(!PLANS.crew.bullets.some(s=>/unlimited.*minutes/i.test(s)));
});

test("launch guard: Starter has no metered price",()=>{
 assert.equal(PLANS.starter.overagePerMinuteCad,null);
 assert.equal(PLANS.starter.features.booking,false);
});
test("launch guard: Pro and Crew overages have positive rates",()=>{
 for(const id of ["pro","crew"])assert.ok(PLANS[id].overagePerMinuteCad>0);
});
test("launch guard: included minutes strictly increase with tier",()=>{
 assert.ok(PLANS.starter.includedMinutes<PLANS.pro.includedMinutes);
 assert.ok(PLANS.pro.includedMinutes<PLANS.crew.includedMinutes);
});
test("launch guard: Crew seats are unlimited but Pro seats are capped",()=>{
 assert.equal(PLANS.crew.maxWorkers,null);
 assert.equal(PLANS.pro.maxWorkers,3);
});
test("launch guard: tier descriptions match configured included minutes",()=>{
 for(const id of ["starter","pro","crew"]){
  const p=PLANS[id],display=p.includedMinutes.toLocaleString("en-CA");
  assert.ok(p.bullets.some(b=>b.includes(display+" minutes")),id+" minute description drift");
 }
});
test("launch guard: overage is cheaper per minute on Crew than Pro",()=>{
 assert.ok(PLANS.crew.overagePerMinuteCad<PLANS.pro.overagePerMinuteCad);
});

test("checkout stays unavailable when Stripe signing secret is absent",()=>{
 const {checkoutReady}=load("billing/access",{process:{env:{STRIPE_SECRET_KEY:"sk_test_fixture",STRIPE_PRICE_STARTER:"price_starter"}}},"{checkoutReady}");
 assert.equal(checkoutReady("starter"),false);
});
test("Starter checkout requires a base price but never an overage price",()=>{
 const {checkoutReady}=load("billing/access",{process:{env:{STRIPE_SECRET_KEY:"sk_test_fixture",STRIPE_PRICE_STARTER:"price_starter",STRIPE_WEBHOOK_SECRET:"whsec_fixture"}}},"{checkoutReady}");
 assert.equal(checkoutReady("starter"),true);
 assert.equal(checkoutReady("pro"),false);
});
test("Pro checkout fails closed without its meter event and overage price",()=>{
 const env={STRIPE_SECRET_KEY:"sk_test_fixture",STRIPE_PRICE_PRO:"price_pro",STRIPE_WEBHOOK_SECRET:"whsec_fixture"};
 const {checkoutReady}=load("billing/access",{process:{env}},"{checkoutReady}");
 assert.equal(checkoutReady("pro"),false);
 env.STRIPE_METER_EVENT_NAME="ringer_overage_minutes_v1";
 assert.equal(checkoutReady("pro"),false);
 env.STRIPE_PRICE_PRO_OVERAGE="price_pro_extra";
 assert.equal(checkoutReady("pro"),true);
});
test("Crew checkout requires its own overage price, not Pro's",()=>{
 const env={STRIPE_SECRET_KEY:"sk_test_fixture",STRIPE_PRICE_CREW:"price_crew",STRIPE_WEBHOOK_SECRET:"whsec_fixture",STRIPE_METER_EVENT_NAME:"ringer_overage_minutes_v1",STRIPE_PRICE_PRO_OVERAGE:"price_pro_extra"};
 const {checkoutReady}=load("billing/access",{process:{env}},"{checkoutReady}");
 assert.equal(checkoutReady("crew"),false);
 env.STRIPE_PRICE_CREW_OVERAGE="price_crew_extra";
 assert.equal(checkoutReady("crew"),true);
});
test("billing access is restricted to the owner of the exact non-demo shop",()=>{
 const {billingAllowed}=load("billing/access",{},"{billingAllowed}");
 assert.equal(billingAllowed("owner",false,"shop-a","shop-a"),true);
 for(const args of [["worker",false,"shop-a","shop-a"],["owner",true,"shop-a","shop-a"],["owner",false,"shop-a","shop-b"],["owner",false,"shop-a",null]])
  assert.equal(billingAllowed(...args),false);
});
test("reverse Stripe price mapping accepts only configured base prices",()=>{
 const env={STRIPE_PRICE_STARTER:"price_starter",STRIPE_PRICE_PRO:"price_pro",STRIPE_PRICE_CREW:"price_crew",STRIPE_PRICE_PRO_OVERAGE:"price_extra"};
 const {planFromPriceId}=load("billing/stripe",{process:{env}},"{planFromPriceId}");
 assert.equal(planFromPriceId("price_starter"),"starter");
 assert.equal(planFromPriceId("price_pro"),"pro");
 assert.equal(planFromPriceId("price_crew"),"crew");
 assert.equal(planFromPriceId("price_extra"),null);
 assert.equal(planFromPriceId("price_unknown"),null);
});

test("checkout readiness never mistakes a blank overage price for a configured one",()=>{
 const env={STRIPE_SECRET_KEY:"sk_test_fixture",STRIPE_PRICE_PRO:"price_pro",STRIPE_WEBHOOK_SECRET:"whsec_fixture",STRIPE_METER_EVENT_NAME:"ringer_overage_minutes_v1",STRIPE_PRICE_PRO_OVERAGE:""};
 const {checkoutReady}=load("billing/access",{process:{env}},"{checkoutReady}");
 assert.equal(checkoutReady("pro"),false);
});
test("Stripe catalog rejects metered prices missing their meter",async()=>{
 const s=fixture();
 const retrieve=s.prices.retrieve;
 s.prices.retrieve=async id=>id==="pro-extra"?{...(await retrieve(id)),recurring:{interval:"month",interval_count:1,usage_type:"metered",meter:null}}:retrieve(id);
 await assert.rejects(check(s,"pro"),/Missing usage meter/);
});
test("Stripe catalog rejects incorrect overage amounts",async()=>{
 await assert.rejects(check(fixture({unit_amount:26}),"crew"),/Unexpected plan price/);
});


test("production checkout is locked until explicit readiness and a live credential",()=>{
 const env={VERCEL_ENV:"production",STRIPE_SECRET_KEY:"rk_live_fixture",STRIPE_PRICE_STARTER:"price_starter",STRIPE_WEBHOOK_SECRET:"whsec_fixture"};
 const {checkoutReady}=load("billing/access",{process:{env}},"{checkoutReady}");
 assert.equal(checkoutReady("starter"),false);
 env.RINGER_BILLING_LIVE_READY="verified";
 assert.equal(checkoutReady("starter"),true);
 env.STRIPE_SECRET_KEY="sk_test_fixture";
 assert.equal(checkoutReady("starter"),false);
 env.STRIPE_SECRET_KEY="not-a-key";
 assert.equal(checkoutReady("starter"),false);
});

test("preview checkout refuses live keys even with operator readiness flag",()=>{
 const env={VERCEL_ENV:"preview",RINGER_BILLING_LIVE_READY:"verified",STRIPE_SECRET_KEY:"rk_live_fixture",STRIPE_PRICE_STARTER:"price_starter",STRIPE_WEBHOOK_SECRET:"whsec_fixture"};
 const {checkoutReady}=load("billing/access",{process:{env}},"{checkoutReady}");
 assert.equal(checkoutReady("starter"),false);
 env.STRIPE_SECRET_KEY="rk_test_fixture";
 assert.equal(checkoutReady("starter"),true);
});

test("Stripe SDK rejects cross-environment credentials before constructing a client",()=>{
 const scenarios=[
  ["production","sk_test_fixture",false],
  ["production","rk_live_fixture",true],
  ["preview","sk_live_fixture",false],
  ["preview","rk_test_fixture",true],
  [undefined,"sk_live_fixture",false],
  [undefined,"sk_test_fixture",true],
  ["development","",false]
 ];
 for(const [deployment,key,allowed] of scenarios){
  const constructed=[];
  class StripeMock{constructor(k){constructed.push(k);}}
  const stripe=load("billing/stripe",{process:{env:{VERCEL_ENV:deployment}},env:()=>key,Stripe:StripeMock},"stripe");
  if(allowed){stripe();stripe();assert.deepEqual(constructed,[key]);}
  else{assert.throws(stripe,/credential mode/);assert.equal(constructed.length,0);}
 }
});
