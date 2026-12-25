const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const ts=require("typescript");
const root=path.join(__dirname,"..");
const file=fs.readFileSync(path.join(root,"src/app/api/cron/sms-reconcile/route.ts"),"utf8");
const compiled=ts.transpileModule(file,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
function harness({authorized=true,enabled=true,error=false,invalid=false,production=false,stale=false,healthError=false}={}){
 const calls={rpc:0};
 const exports={};
 const requireMock=(name)=>{
  if(name==="next/server")return {NextResponse:{json:(body,{status=200}={})=>({body,status})}};
  if(name==="@/lib/cron")return {cronAuthorized:()=>authorized};
  if(name==="@/lib/supabase/admin")return {supabaseAdmin:()=>({rpc:async(name)=>{calls.rpc++;return error || (healthError && name==="customer_sms_reconciliation_health")?{data:null,error:new Error("db")}:{data:name==="customer_sms_reconciliation_health"?[{stale_unmatched:stale?3:0,stale_unknown:stale?2:0}]:[{processed:invalid?-1:2,unmatched:1}],error:null};}})};
  throw Error("unexpected import "+name);
 };
 new Function("require","exports",compiled)(requireMock,exports);
 const keys=["RINGER_TRACKED_CUSTOMER_SMS","RINGER_DEPLOYMENT_ENV","RINGER_SMS_RECONCILE_CRON","VERCEL_ENV"];
 const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 Object.assign(process.env,{RINGER_TRACKED_CUSTOMER_SMS:enabled?"sandbox-only":"off",RINGER_DEPLOYMENT_ENV:"sandbox",RINGER_SMS_RECONCILE_CRON:"enabled",VERCEL_ENV:production?"production":"preview"});
 return {calls,run:()=>exports.GET(new Request("https://sandbox.example.test/api/cron/sms-reconcile")),restore:()=>{for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}};
}
test("unauthorized cron never accesses DB",async()=>{const h=harness({authorized:false});try{assert.equal((await h.run()).status,401);assert.equal(h.calls.rpc,0);}finally{h.restore();}});
test("disabled cron never accesses DB",async()=>{const h=harness({enabled:false});try{assert.equal((await h.run()).status,503);assert.equal(h.calls.rpc,0);}finally{h.restore();}});
test("authorized sandbox cron reports bounded reconciliation",async()=>{const h=harness();try{const r=await h.run();assert.equal(r.status,200);assert.deepEqual(r.body,{processed:2,unmatched:1,staleUnmatched:0,staleUnknown:0});assert.equal(h.calls.rpc,2);}finally{h.restore();}});
test("database error fails closed",async()=>{const h=harness({error:true});try{assert.equal((await h.run()).status,503);}finally{h.restore();}});
test("reconciliation schedule is present",()=>{const config=JSON.parse(fs.readFileSync(path.join(root,"vercel.json"),"utf8"));assert.ok(config.crons.some(c=>c.path==="/api/cron/sms-reconcile"&&c.schedule==="*/10 * * * *"));});

test("invalid database counters fail closed",async()=>{const h=harness({invalid:true});try{assert.equal((await h.run()).status,503);}finally{h.restore();}});

test("production Vercel environment denies reconciliation even with flags enabled",async()=>{const h=harness({production:true});try{assert.equal((await h.run()).status,503);assert.equal(h.calls.rpc,0);}finally{h.restore();}});

test("stale SMS counters are returned for operator review",async()=>{const h=harness({stale:true});const original=console.error;const warnings=[];console.error=(...args)=>warnings.push(args);try{const r=await h.run();assert.equal(r.status,200);assert.equal(r.body.staleUnmatched,3);assert.equal(r.body.staleUnknown,2);assert.equal(warnings.length,1);}finally{console.error=original;h.restore();}});
test("health RPC failure does not claim successful reconciliation",async()=>{const h=harness({healthError:true});try{assert.equal((await h.run()).status,503);assert.equal(h.calls.rpc,2);}finally{h.restore();}});
