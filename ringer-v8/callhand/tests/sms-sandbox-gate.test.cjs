const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = p => fs.readFileSync(path.join(__dirname, "..", "src", "lib", p), "utf8");

test("tracked customer SMS requires both explicit sandbox flags", () => {
  const source = read("customer-texts.ts");
  assert.match(source, /RINGER_TRACKED_CUSTOMER_SMS === "sandbox-only"/);
  assert.match(source, /RINGER_DEPLOYMENT_ENV === "sandbox"/);
  assert.match(source, /sendTrackedCustomerSms\(data\.id\)/);
  assert.match(source, /tracked \? \{ send_state: "pending" \} : \{\}/);
});

test("legacy production SMS path remains separate", () => {
  const source = read("customer-texts.ts");
  assert.match(source, /return \(await sendSms\(to, body\)\) === "accepted"/);
});

test("claimed sender never automatically reclaims ambiguous SMS", () => {
  const source = read("tracked-customer-sms.ts");
  assert.match(source, /claim_customer_sms/);
  assert.match(source, /\.eq\("claim_token", claimToken\)/);
  assert.match(source, /submission_uncertain/);
});

test("direct tracked sender is also sandbox-gated", () => {
  const source = read("tracked-customer-sms.ts");
  assert.match(source, /RINGER_TRACKED_CUSTOMER_SMS !== "sandbox-only"/);
  assert.match(source, /RINGER_DEPLOYMENT_ENV !== "sandbox"/);
  assert.match(source, /if \(!smsConfigured\(\)\) return "skipped"/);
});

test("post-persistence reconciliation fetches provider SID without creating again", () => {
  const source = read("tracked-customer-sms.ts");
  assert.match(source, /trackedSms\(row\.to_number, row\.body, sid\)/);
  assert.match(source, /transition_customer_sms/);
  assert.match(source, /transitioned === true/);
});

test("signed callback uses atomic transition and fails closed outside sandbox", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "src", "app", "api", "sms", "twilio-status", "route.ts"), "utf8");
  assert.match(source, /RINGER_DEPLOYMENT_ENV !== "sandbox"/);
  assert.match(source, /transition_customer_sms/);
  assert.match(source, /updated !== true/);
  assert.match(source, /validateRequest/);
});

test("tracked SMS rejects malformed provider SID and cannot auto-resend", () => {
  const source = read("tracked-customer-sms.ts");
  assert.match(source, /\^SM\[a-f0-9\]\{32\}\$/i);
  assert.match(source, /claim_customer_sms/);
  assert.doesNotMatch(source, /sendSms\(/);
});

test("customer SMS wrapper accepts delivered outcomes and refuses production sandbox mismatch", async () => {
  const ts = require("typescript");
  const compiled = ts.transpileModule(read("customer-texts.ts"), {
    compilerOptions: {module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}
  }).outputText;
  let inserts = 0, trackedCalls = 0, legacyCalls = 0;
  const db = {from: () => ({insert: () => {
    inserts++;
    return {select: () => ({single: async () => ({data:{id:"test-id"},error:null})})};
  }})};
  const mocks = {
    "@/lib/supabase/admin": {supabaseAdmin:()=>db},
    "@/lib/notify": {smsConfigured:()=>true,sendSms:async()=>{legacyCalls++;return "accepted";}},
    "@/lib/tracked-customer-sms": {sendTrackedCustomerSms:async()=>{trackedCalls++;return "delivered";}},
    "@/lib/scheduling": {formatLocal:()=> "Monday at 8 AM"},
    "@/lib/plans": {getPlan:()=>({features:{customerTexts:true}})}
  };
  const exports = {};
  new Function("require","exports",compiled)(name => {
    if (!(name in mocks)) throw Error("unexpected dependency "+name);
    return mocks[name];
  },exports);
  const keys = ["RINGER_TRACKED_CUSTOMER_SMS","RINGER_DEPLOYMENT_ENV","VERCEL_ENV"];
  const previous = Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  try {
    Object.assign(process.env,{RINGER_TRACKED_CUSTOMER_SMS:"sandbox-only",RINGER_DEPLOYMENT_ENV:"sandbox",VERCEL_ENV:"preview"});
    const company = {id:"test-company",name:"Test Plumbing",plan:"test",timezone:"America/Toronto"};
    const job = {id:"test-job",scheduled_start:"2026-12-28T13:00:00Z",customerPhone:"+14165550123"};
    assert.equal(await exports.sendCustomerText(company,"confirmation",job),true);
    assert.deepEqual([inserts,trackedCalls,legacyCalls],[1,1,0]);
    process.env.VERCEL_ENV = "production";
    assert.equal(await exports.sendCustomerText(company,"confirmation",job),false);
    assert.deepEqual([inserts,trackedCalls,legacyCalls],[1,1,0]);
  } finally {
    for(const [key,value] of Object.entries(previous)) {
      if(value===undefined) delete process.env[key]; else process.env[key]=value;
    }
  }
});

test("tracked missed-call requests reserve atomically, fail closed and never fall back", async () => {
  const ts = require("typescript");
  const compiled = ts.transpileModule(read("customer-texts.ts"), {
    compilerOptions: {module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}
  }).outputText;
  const calls = {rpc:0,tracked:0,legacy:0};
  let response = {data:"reserved-test-id",error:null};
  const db = {rpc:async(name,args)=>{
    calls.rpc++;
    assert.equal(name,"reserve_missed_call_sms");
    assert.equal(args.p_company_id,"test-company");
    assert.equal(args.p_to,"416-555-0186");
    assert.match(args.p_body,/Reply STOP to opt out/);
    return response;
  },from:()=>{throw Error("tracked missed call must not use non-atomic path");}};
  const mocks = {
    "@/lib/supabase/admin":{supabaseAdmin:()=>db},
    "@/lib/notify":{smsConfigured:()=>true,sendSms:async()=>{calls.legacy++;throw Error("unexpected legacy send");}},
    "@/lib/tracked-customer-sms":{sendTrackedCustomerSms:async(id)=>{assert.equal(id,"reserved-test-id");calls.tracked++;return "accepted";}},
    "@/lib/scheduling":{formatLocal:()=>""},
    "@/lib/plans":{getPlan:()=>({features:{missedCallTextBack:true}})}
  };
  const exports={};
  new Function("require","exports",compiled)(name=>{if(!(name in mocks))throw Error(name);return mocks[name];},exports);
  const keys=["RINGER_TRACKED_CUSTOMER_SMS","RINGER_DEPLOYMENT_ENV","VERCEL_ENV"];
  const previous=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  try {
    Object.assign(process.env,{RINGER_TRACKED_CUSTOMER_SMS:"sandbox-only",RINGER_DEPLOYMENT_ENV:"sandbox",VERCEL_ENV:"preview"});
    const c={id:"test-company",name:"Test Plumbing",plan:"pro",timezone:"America/Toronto"};
    const send=()=>exports.sendCustomerText(c,"missed_call",null,"416-555-0186");
    assert.equal(await send(),true);
    response={data:null,error:null};
    assert.equal(await send(),false);
    response={data:null,error:{message:"not available"}};
    assert.equal(await send(),false);
    assert.deepEqual(calls,{rpc:3,tracked:1,legacy:0});
    process.env.VERCEL_ENV="production";
    assert.equal(await send(),false);
    assert.deepEqual(calls,{rpc:3,tracked:1,legacy:0});
  } finally {
    for(const [key,value] of Object.entries(previous)) {
      if(value===undefined) delete process.env[key]; else process.env[key]=value;
    }
  }
});
