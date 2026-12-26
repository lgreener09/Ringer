// Execute the actual callback handler with signed-request and DB mocks; no network or paid SMS.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const base = path.join(__dirname, "../src");
function compile(file) {
  return ts.transpileModule(fs.readFileSync(path.join(base,file),"utf8"), {
    compilerOptions: {module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}
  }).outputText;
}
const status = {exports:{}};
new Function("module","exports",compile("lib/twilio-sms-status.ts"))(status,status.exports);
const states = {exports:{}};
new Function("module","exports",compile("lib/sms-delivery-state.ts"))(states,states.exports);
const SID = "SM"+"a".repeat(32);
function harness({valid=true,known=false,current="accepted",next="delivered",rpcSuccess=true,production=false}={}) {
 const calls={inbox:0,transition:0};
 const db={
   from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:known?{id:"test",send_state:current,provider_sid:SID}:null,error:null})})})}),
   rpc:async(name)=>{
     if(name==="record_customer_sms_callback"){calls.inbox++;return {data:rpcSuccess,error:null};}
     if(name==="transition_customer_sms"){calls.transition++;return {data:rpcSuccess,error:null};}
     throw Error("unexpected RPC "+name);
   }
 };
 const exports={};
 const requireMock=name=>{
  if(name==="twilio")return {__esModule:true,default:{validateRequest:()=>valid}};
  if(name==="next/server")return {NextResponse:{json:(body,{status=200}={})=>({status,body})}};
  if(name==="@/lib/supabase/admin")return {supabaseAdmin:()=>db};
  if(name==="@/lib/sms-delivery-state")return states.exports;
  if(name==="@/lib/twilio-sms-status")return status.exports;
  throw Error("unexpected import "+name);
 };
 new Function("require","exports",compile("app/api/sms/twilio-status/route.ts"))(requireMock,exports);
 const prior=Object.fromEntries(["RINGER_TRACKED_CUSTOMER_SMS","RINGER_DEPLOYMENT_ENV","TWILIO_AUTH_TOKEN","TWILIO_SMS_STATUS_CALLBACK_URL","VERCEL_ENV"].map(k=>[k,process.env[k]]));
 Object.assign(process.env,{RINGER_TRACKED_CUSTOMER_SMS:"sandbox-only",RINGER_DEPLOYMENT_ENV:"sandbox",TWILIO_AUTH_TOKEN:"test",TWILIO_SMS_STATUS_CALLBACK_URL:"https://sandbox.example.test/api/sms/twilio-status",VERCEL_ENV:production?"production":"preview"});
 return {
  calls,
  async send(raw="MessageSid="+SID+"&MessageStatus="+next, contentType="application/x-www-form-urlencoded") {
   return exports.POST(new Request("https://sandbox.example.test/api/sms/twilio-status",{
    method:"POST",headers:{"content-type":contentType,"x-twilio-signature":"mock"},body:raw
   }));
  },
  restore(){for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
 };
}
test("early signed callback is durably deferred",async()=>{
 const h=harness();try{const r=await h.send();assert.equal(r.status,200);assert.equal(r.body.deferred,true);assert.equal(h.calls.inbox,1);}finally{h.restore();}
});
test("invalid signature cannot reach database inbox",async()=>{
 const h=harness({valid:false});try{assert.equal((await h.send()).status,403);assert.equal(h.calls.inbox,0);}finally{h.restore();}
});
test("duplicate form fields are rejected before signature validation",async()=>{
 const h=harness();try{assert.equal((await h.send("MessageSid="+SID+"&MessageSid="+SID+"&MessageStatus=delivered")).status,400);assert.equal(h.calls.inbox,0);}finally{h.restore();}
});
test("known signed callback transitions atomically",async()=>{
 const h=harness({known:true});try{assert.equal((await h.send()).status,200);assert.equal(h.calls.transition,1);assert.equal(h.calls.inbox,0);}finally{h.restore();}
});
test("late accepted callback is acknowledged without downgrading delivered",async()=>{
 const h=harness({known:true,current:"delivered",next:"accepted"});try{assert.equal((await h.send()).status,200);assert.equal(h.calls.transition,0);}finally{h.restore();}
});
test("unavailable inbox fails closed rather than losing callback",async()=>{
 const h=harness({rpcSuccess:false});try{assert.equal((await h.send()).status,503);assert.equal(h.calls.inbox,1);}finally{h.restore();}
});

test("production callback hard-stop prevents database writes even with sandbox flags",async()=>{
 const h=harness({production:true});try{assert.equal((await h.send()).status,503);assert.deepEqual(h.calls,{inbox:0,transition:0});}finally{h.restore();}
});
test("callback byte limit rejects multibyte payload without declared content-length",async()=>{
 const h=harness();try{assert.equal((await h.send("MessageSid="+SID+"&MessageStatus=delivered&extra="+"é".repeat(4100))).status,413);assert.deepEqual(h.calls,{inbox:0,transition:0});}finally{h.restore();}
});
test("callback accepts form charset parameter but rejects lookalike media type",async()=>{
 const h=harness();try{
  assert.equal((await h.send(undefined,"application/x-www-form-urlencoded-malicious")).status,415);
  assert.deepEqual(h.calls,{inbox:0,transition:0});
  assert.equal((await h.send(undefined,"application/x-www-form-urlencoded; charset=utf-8")).status,200);
  assert.equal(h.calls.inbox,1);
 }finally{h.restore();}
});
