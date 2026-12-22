const test=require("node:test");
const assert=require("node:assert/strict");
const {stripTypeScriptTypes}=require("node:module");
const fs=require("node:fs");
function load(path,scope,names){
 const src=stripTypeScriptTypes(fs.readFileSync("src/"+path+".ts","utf8"))
  .replace(/^import .*$/gm,"").replace(/export /g,"");
 return Function(...Object.keys(scope),src+"\nreturn {"+names+"}")( ...Object.values(scope));
}
test("only a live shop owner can open billing for the current shop",()=>{
 const env={};
 const {billingAllowed,checkoutReady}=load("lib/billing/access",{process:{env}},"billingAllowed,checkoutReady");
 assert.equal(billingAllowed("owner",false,"A","A"),true);
 for(const args of [["owner",false,"A","B"],["dispatcher",false,"A","A"],["owner",true,"A","A"]])
  assert.equal(billingAllowed(...args),false);
 assert.equal(checkoutReady("starter"),false);
 Object.assign(env,{STRIPE_SECRET_KEY:"test",STRIPE_WEBHOOK_SECRET:"test",STRIPE_PRICE_STARTER:"fixture",STRIPE_PRICE_PRO:"fixture"});
 assert.equal(checkoutReady("starter"),true);
 assert.equal(checkoutReady("pro"),false);
 Object.assign(env,{STRIPE_METER_EVENT_NAME:"minutes",STRIPE_PRICE_PRO_OVERAGE:"fixture"});
 assert.equal(checkoutReady("pro"),true);
});
test("out-of-order observations retain booking and completion flags",async()=>{
 const row={};
 const {observe}=load("app/api/voice/vapi/route",{phoneKey:()=>"",supabaseAdmin:()=>({from(t){
  assert.equal(t,"call_watch");return {upsert(v,opt){assert.equal(opt.onConflict,"company_id,call_ref");Object.assign(row,v);return {}}}
 }})},"observe");
 for(const phase of ["finish","attempt","start","start"])assert.equal(await observe({id:"a"},{call:{id:"call"}},phase),true);
 assert.deepEqual(row,{company_id:"a",call_ref:"call",attempted:true,finished:true});
});
test("failed report persistence returns 503 before any downstream effects",async()=>{
 const db={from(){return {select(){return this},eq(){return this},maybeSingle(){return {data:{id:"a"}}},upsert(){return {error:true}}}}};
 const {POST}=load("app/api/voice/vapi/route",{supabaseAdmin:()=>db,process:{env:{VAPI_SERVER_SECRET:"test"}},
  NextResponse:{json:(_,opts)=>opts},console:{error(){}}},"POST");
 const run=id=>POST({headers:{get:()=>"test"},json:async()=>({message:{type:"end-of-call-report",phoneNumber:{number:"line"},call:{id}}})});
 assert.equal((await run("one")).status,503);
 assert.equal((await run("")).status,400);
});
test("onboarding normalizes numbers and reuses a submitted setup request",async()=>{
 const source=fs.readFileSync("src/app/onboarding/page.tsx","utf8").split("export default async function")[0];
 const {phoneKey}=load("lib/voice/identity",{},"phoneKey");
 const rows=new Map();
 const db={async rpc(_,v){if(rows.has(v.p_slug))return {error:{code:"23505"}};rows.set(v.p_slug,v);return {}},
 from(table){assert.equal(table,"companies");let saved;
   return {select(fields){assert.match(fields,/slug, name, trade_pack/);return this},
     eq(key,slug){assert.equal(key,"slug");saved=rows.get(slug);return this},
     maybeSingle(){return {data:saved?{id:"a",slug:saved.p_slug,name:saved.p_name,trade_pack:saved.p_trade_pack,
       owner_phone:saved.p_owner_phone,terms_version:saved.p_terms_version}:null}}}}};
 const create=Function("listTradePacks","phoneKey","redirect","supabaseServer","TERMS_VERSION",
 stripTypeScriptTypes(source).replace(/^import .*$/gm,"")+"\nreturn createCompany")(
 ()=>[{id:"plumbing"}],phoneKey,url=>{throw Error(url)},async()=>db,"test");
 const form=new FormData();
 for(const [k,v] of Object.entries({name:"Shop",request:"a".repeat(32),phone:"416 555 0123",terms:"on"}))form.set(k,v);
 for(let i=0;i<2;i++)await assert.rejects(create(form),/welcome=1/);
 assert.equal(rows.size,1);assert.equal([...rows.values()][0].p_owner_phone,"+14165550123");
 form.set("phone","416 555 0124");await assert.rejects(create(form),/setup-unconfirmed/);
 assert.equal(rows.size,1);
 form.set("phone","123");await assert.rejects(create(form),/10-digit/);
});

test("ambiguous onboarding submissions cannot create a shop or accept terms",async()=>{
 const src=fs.readFileSync("src/app/onboarding/page.tsx","utf8").split("export default async function")[0];
 let reads=0;
 const create=Function("redirect","supabaseServer",stripTypeScriptTypes(src).replace(/^import .*$/gm,"")+"\nreturn createCompany")(
   url=>{throw Error(url)},async()=>{reads++});
 const base={name:"Fixture",trade:"plumbing",phone:"4165550123",terms:"on",request:"b".repeat(32)};
 for(const key of Object.keys(base)){
   const form=new FormData();
   for(const [k,v] of Object.entries(base))form.set(k,v);
   form.append(key,"conflict");
   await assert.rejects(create(form),/Reload the setup form/);
   form.set(key,new Blob(["fixture"]),"fixture.txt");
   await assert.rejects(create(form),/Reload the setup form/);
 }
 assert.equal(reads,0);
});
