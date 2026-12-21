// Exercise the app's handlers with synthetic data only. No SDK, network or environment access.
const test = require("node:test");
const assert = require("node:assert/strict");
const {stripTypeScriptTypes} = require("node:module");
const fs = require("node:fs");

function moduleUnderTest(path, scope, names) {
  const code = stripTypeScriptTypes(fs.readFileSync("src/"+path+".ts","utf8"))
    .replace(/^import .*$/gm,"").replace(/export /g,"");
  return Function(...Object.keys(scope),code+"\nreturn {"+names+"}")(...Object.values(scope));
}

function fixture(options={}) {
  const sessions=[], writes=[], customers=[];
  const shop={id:"shop",name:"Demo Plumbing",is_demo:false,...options.company};
  const vars={VERCEL_ENV:"preview",NEXT_PUBLIC_APP_URL:"https://example.invalid",
    STRIPE_SECRET_KEY:"mock",STRIPE_WEBHOOK_SECRET:"mock",STRIPE_METER_EVENT_NAME:"minutes",
    STRIPE_PRICE_STARTER:"starter",STRIPE_PRICE_PRO:"pro",STRIPE_PRICE_CREW:"crew",
    STRIPE_PRICE_PRO_OVERAGE:"pro-extra",STRIPE_PRICE_CREW_OVERAGE:"crew-extra",...options.vars};
  const env=k=>vars[k];
  const scope={process:{env:vars},env,console:{error(){}},
    NextResponse:{json:(body,opts)=>({body,status:opts?.status??200}),redirect:(url,status)=>({url:String(url),status})},
    requireCompany:async()=>({role:options.role??"owner",company:shop,userId:"owner"})};
  Object.assign(scope,moduleUnderTest("lib/plans",{},"PLANS"),
    moduleUnderTest("lib/billing/stripe",scope,"basePriceId,overagePriceId,planFromPriceId"),
    moduleUnderTest("lib/billing/access",scope,"billingAllowed,checkoutReady"));
  Object.assign(scope,moduleUnderTest("lib/billing/catalog",scope,"checkCatalog"));
  const db={from(table){
    assert.equal(table,"companies");
    const filters={};
    let patch;
    return {update(p){patch=p;return this},eq(k,v){filters[k]=v;return this},
      is(k,v){filters[k]=v;return this},select(){return this},async single(){
        if(options.lost || Object.entries(filters).some(([k,v])=>(shop[k]??null)!==v))return {error:true};
        writes.push({filters,patch});Object.assign(shop,patch);return {data:{id:shop.id}};
      }};
  }};
  const api={
    prices:{retrieve:async id=>({active:true,livemode:false,currency:"cad",billing_scheme:"per_unit",
      unit_amount:{starter:7900,pro:24900,crew:49900,"pro-extra":55,"crew-extra":45}[id],
      recurring:{interval:"month",interval_count:1,usage_type:id.endsWith("-extra")?"metered":"licensed",meter:"m"},
      ...options.price})},
    billing:{meters:{retrieve:async()=>({status:"active",livemode:false,event_name:"minutes",
      default_aggregation:{formula:"sum"},customer_mapping:{event_payload_key:"stripe_customer_id"},
      value_settings:{event_payload_key:"value"},...options.meter})}},
    customers:{create:async(data,opts)=>{customers.push({data,opts});return {id:"cust"}}},
    checkout:{sessions:{create:async data=>{sessions.push(data);return {url:"https://example.invalid/checkout"}}}},
    webhooks:{constructEvent:(body,sig)=>{if(sig!=="fixture")throw Error("rejected");return JSON.parse(body)}},
    subscriptions:{retrieve:async id=>{assert.equal(id,"sub");return subscription()}}
  };
  const subscription=(status="active")=>({id:"sub",customer:"cust",metadata:{company_id:"shop"},status,
    items:{data:sessions[0].line_items.map(item=>({price:{id:item.price},current_period_start:1700000000}))}});
  Object.assign(scope,{stripe:()=>api,supabaseAdmin:()=>db});
  const checkout=moduleUnderTest("app/api/billing/checkout/route",scope,"POST").POST;
  const webhook=moduleUnderTest("app/api/stripe/webhook/route",scope,"POST").POST;
  return {sessions,writes,customers,shop,subscription,
    start:(plan,company_id="shop")=>checkout({formData:async()=>new Map(Object.entries({company_id,plan}))}),
    event:(type,object,sig="fixture")=>webhook({headers:{get:()=>sig},text:async()=>JSON.stringify({type,data:{object}})})};
}

for(const plan of ["starter","pro","crew"])test("synthetic "+plan+" checkout, activation, replay and cancellation",async()=>{
  const f=fixture();
  assert.equal((await f.start(plan)).status,303);
  assert.equal(f.customers[0].opts.idempotencyKey,"shop-customer-shop");
  const session=f.sessions[0];
  assert.equal(session.mode,"subscription");
  assert.equal(session.customer,"cust");
  assert.equal(session.allow_promotion_codes,true);
  assert.deepEqual(session.subscription_data.metadata,{company_id:"shop",plan});
  assert.deepEqual(session.line_items,[{price:plan,quantity:1},...plan==="starter"?[]:[{price:plan+"-extra"}]]);
  assert.equal(f.shop.plan,undefined);
  await f.event("checkout.session.completed",{subscription:"sub",client_reference_id:session.client_reference_id});
  assert.equal(f.shop.plan,plan);
  assert.equal(f.shop.subscription_status,"active");
  assert.deepEqual(f.writes.at(-1).filters,{id:"shop",stripe_customer_id:"cust"});
  const snapshot={...f.shop};
  await f.event("customer.subscription.updated",f.subscription());
  assert.deepEqual(f.shop,snapshot);
  assert.equal((await f.start(plan)).url,"https://example.invalid/dashboard/billing");
  assert.equal(f.sessions.length,1);
  await f.event("customer.subscription.deleted",f.subscription("canceled"));
  assert.equal(f.shop.subscription_status,"canceled");
});
test("invalid access and unavailable catalog stop checkout before customer creation",async()=>{
  for(const [opts,shop,plan,status] of [
    [{role:"worker"},"shop","starter",403],[{company:{is_demo:true}},"shop","pro",403],
    [{},"different","crew",403],[{},"shop","invalid",400],
    [{price:{livemode:true}},"shop","pro",503],[{price:{unit_amount:14900}},"shop","pro",503],
    [{meter:{status:"inactive"}},"shop","crew",503],[{vars:{STRIPE_PRICE_PRO_OVERAGE:""}},"shop","pro",503]
  ]){
    const f=fixture(opts);
    assert.equal((await f.start(plan,shop)).status,status);
    assert.deepEqual([f.customers,f.sessions,f.writes],[[],[],[]]);
  }
});
test("lost customer save blocks checkout and rejected or mismatched events cannot activate a shop",async()=>{
  const lost=fixture({lost:true});
  assert.equal((await lost.start("pro")).status,409);
  assert.equal(lost.sessions.length,0);
  const f=fixture();
  await f.start("pro");
  assert.equal((await f.event("customer.subscription.created",f.subscription(),"bad")).status,400);
  await assert.rejects(f.event("checkout.session.completed",{subscription:"sub",client_reference_id:"different"}),/mismatch/);
  await assert.rejects(f.event("customer.subscription.updated",{...f.subscription(),customer:"different"}),/incomplete/);
  assert.equal(f.writes.length,1);
  assert.equal(f.shop.plan,undefined);
});
