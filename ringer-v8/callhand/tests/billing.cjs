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
   unit_amount:{starter:4900,pro:14900,crew:29900,"pro-extra":30,"crew-extra":25}[id],
   recurring:{interval:"month",interval_count:1,usage_type:id.includes("extra")?"metered":"licensed",meter:"meter"},...price})},
 billing:{meters:{retrieve:async()=>({status:"active",livemode:false,event_name:"minutes",default_aggregation:{formula:"sum"},
 customer_mapping:{event_payload_key:"stripe_customer_id"},value_settings:{event_payload_key:"value"},...meter})}}
});
test("all CAD base prices and metered rates match the catalog",async()=>{
 for(const id of ["starter","pro","crew"])await check(fixture(),id);
 for(const patch of [{currency:"usd"},{unit_amount:14901},{active:false},{livemode:true},{transform_quantity:{divide_by:2}}])
   await assert.rejects(check(fixture(patch),"pro"));
 for(const patch of [{event_name:"other"},{status:"inactive"},{default_aggregation:{formula:"count"}}])
   await assert.rejects(check(fixture({},patch),"crew"));
});
test("overlapping usage retries keep a stable event and advance only the difference",async()=>{
 const submitted=[], saved=[];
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
 assert.equal(meters.length,1);assert.deepEqual(prices.map(p=>p.unit_amount),[4900,14900,30,29900,25]);
 prices[0].currency="usd";await assert.rejects(configure(s,PLANS,true),/mismatch/);
});

test("subscription checkout permits discount codes without automatically applying a live coupon",()=>{
 const source=fs.readFileSync("src/app/api/billing/checkout/route.ts","utf8");
 assert.match(source,/allow_promotion_codes:\s*true/);
 assert.match(source,/mode:\s*"subscription"/);
 assert.doesNotMatch(source,/discounts:\s*\[/);
 assert.doesNotMatch(source,/RINGERFOUNDING20|RINGER_FOUNDING10_20OFF_6MO/);
});
test("subscription checkout enforces owner access, validates catalog and blocks duplicate active subscriptions",()=>{
 const source=fs.readFileSync("src/app/api/billing/checkout/route.ts","utf8");
 assert.match(source,/billingAllowed\(role,\s*company\.is_demo,\s*company\.id,/);
 assert.match(source,/checkCatalog\(s,\s*plan\)/);
 assert.match(source,/company\.stripe_subscription_id\s*&&/);
 assert.match(source,/\["canceled","incomplete_expired"\]/);
});
test("Stripe webhook verifies signature before subscription sync and scopes updates by customer",()=>{
 const source=fs.readFileSync("src/app/api/stripe/webhook/route.ts","utf8");
 assert.match(source,/webhooks\.constructEvent\(/);
 assert.match(source,/env\("STRIPE_WEBHOOK_SECRET"\)/);
 assert.match(source,/\.eq\("stripe_customer_id",\s*customerId\)/);
 assert.match(source,/Subscription shop mismatch/);
});
