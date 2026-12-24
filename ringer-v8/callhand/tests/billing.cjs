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
