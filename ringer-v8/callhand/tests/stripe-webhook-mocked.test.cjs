// Executable Stripe webhook route tests. All Stripe and Supabase calls are mocks.
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const ts=require("typescript");
const compiled=ts.transpileModule(fs.readFileSync(path.join(__dirname,"../src/app/api/stripe/webhook/route.ts"),"utf8"),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}
}).outputText;

function fixture(overrides={}){
 return {id:"sub_current",livemode:false,customer:"cus_test",metadata:{company_id:"shop_test"},status:"active",created:100,
  items:{has_more:false,data:[
   {id:"si_base",price:{id:"price_pro"},quantity:1,current_period_start:1700000000},
   {id:"si_extra",price:{id:"price_pro_overage"},current_period_start:1700000000}
  ]},...overrides};
}
function harness({event,canonical=fixture(),old=null,shop={stripe_sync_revision:3,stripe_subscription_id:null,subscription_status:"trialing"},
 validSignature=true,casConflict=false}={}){
 const calls={lookups:0,retrieves:[],patches:[],filters:[]};
 const db={from(table){
  assert.equal(table,"companies");
  return {
   select(){calls.lookups++;return {eq(){return this},maybeSingle:async()=>({data:shop,error:null})};},
   update(patch){calls.patches.push(patch);return {eq(k,v){calls.filters.push([k,v]);return this;},is(k,v){calls.filters.push([k,v]);return this;},
    select(){return this},maybeSingle:async()=>({data:casConflict?null:{id:"shop_test"},error:null})};}
  };
 }};
 const actualEvent=event??{type:"customer.subscription.updated",livemode:false,data:{object:fixture()}};
 const stripe={webhooks:{constructEvent:()=>{if(!validSignature)throw Error("bad signature");return actualEvent;}},
  subscriptions:{retrieve:async(id)=>{calls.retrieves.push(id);return id===old?.id?old:canonical;}}};
 const mocks={
  "next/server":{NextResponse:{json:(body,{status=200}={})=>({body,status})}},
  "@/lib/billing/stripe":{stripe:()=>stripe,planFromPriceId:id=>id==="price_pro"?"pro":null,overagePriceId:id=>id==="pro"?"price_pro_overage":null},
  "@/lib/supabase/admin":{supabaseAdmin:()=>db},
  "@/lib/env":{env:()=>"fake"}
 };
 const exports={};
 new Function("require","exports","process","console",compiled)(name=>{if(!(name in mocks))throw Error(name);return mocks[name];},exports,{env:{VERCEL_ENV:"preview"}},{error(){}});
 return {calls,send:()=>exports.POST(new Request("https://example.test/api/stripe/webhook",{method:"POST",headers:{"stripe-signature":"mock"},body:"{}"}))};
}
test("Stripe webhook uses canonical current state, exact tenant and revision",async()=>{
 const h=harness();
 assert.equal((await h.send()).status,200);
 assert.deepEqual(h.calls.retrieves,["sub_current"]);
 assert.equal(h.calls.patches[0].stripe_sync_revision,4);
 assert.equal(h.calls.patches[0].plan,"pro");
 assert.equal(h.calls.patches[0].subscription_status,"active");
 assert.ok(h.calls.filters.some(([key,v])=>key==="stripe_sync_revision"&&v===3));
 assert.ok(h.calls.filters.some(([key,v])=>key==="id"&&v==="shop_test"));
 assert.ok(h.calls.filters.some(([key,v])=>key==="stripe_customer_id"&&v==="cus_test"));
});
test("Stripe webhook rejects bad signature and wrong environment before provider or database access",async()=>{
 const invalid=harness({validSignature:false});
 assert.equal((await invalid.send()).status,400);
 assert.deepEqual(invalid.calls,{lookups:0,retrieves:[],patches:[],filters:[]});
 const live=harness({event:{type:"customer.subscription.updated",livemode:true,data:{object:fixture()}}});
 assert.equal((await live.send()).status,400);
 assert.deepEqual(live.calls,{lookups:0,retrieves:[],patches:[],filters:[]});
});
test("Stripe webhook refuses a canonical company mismatch and unknown price combination",async()=>{
 for(const canonical of [
  fixture({metadata:{company_id:"another_shop"}}),
  fixture({items:{has_more:false,data:[{id:"si_bad",price:{id:"wrong"},quantity:1}]}}),
  fixture({items:{has_more:false,data:[{id:"si_base",price:{id:"price_pro"},quantity:1,current_period_start:1700000000}]}}),
  fixture({livemode:true})
 ]){
  const h=harness({canonical});
  assert.equal((await h.send()).status,503);
  assert.equal(h.calls.patches.length,0);
 }
});
test("Stripe webhook returns retryable error if revision changed concurrently",async()=>{
 const h=harness({casConflict:true});
 assert.equal((await h.send()).status,503);
 assert.equal(h.calls.patches.length,1);
});
test("Stripe webhook uses current cancellation rather than replaying an older active event",async()=>{
 const h=harness({canonical:fixture({status:"canceled"}),shop:{stripe_sync_revision:3,stripe_subscription_id:"sub_current",subscription_status:"active"}});
 assert.equal((await h.send()).status,200);
 assert.equal(h.calls.patches[0].subscription_status,"canceled");
 assert.equal(h.calls.patches[0].plan,undefined);
});
test("terminal event for a previous subscription cannot overwrite a successor",async()=>{
 const h=harness({canonical:fixture({status:"canceled"}),shop:{stripe_sync_revision:3,stripe_subscription_id:"sub_successor",subscription_status:"active"}});
 assert.equal((await h.send()).status,200);
 assert.equal(h.calls.patches.length,0);
});
test("completed checkout replaces an older canceled subscription only with a newer verified one",async()=>{
 const event={type:"checkout.session.completed",livemode:false,data:{object:{mode:"subscription",subscription:{id:"sub_current"},customer:"cus_test",client_reference_id:"shop_test"}}};
 const shop={stripe_sync_revision:3,stripe_subscription_id:"sub_previous",subscription_status:"canceled"};
 const allowed=harness({event,shop,old:fixture({id:"sub_previous",status:"canceled",created:99})});
 assert.equal((await allowed.send()).status,200);
 assert.deepEqual(allowed.calls.retrieves,["sub_current","sub_previous"]);
 assert.equal(allowed.calls.patches[0].stripe_subscription_id,"sub_current");
 const stale=harness({event,shop,old:fixture({id:"sub_previous",status:"canceled",created:101})});
 assert.equal((await stale.send()).status,503);
 assert.equal(stale.calls.patches.length,0);
});
