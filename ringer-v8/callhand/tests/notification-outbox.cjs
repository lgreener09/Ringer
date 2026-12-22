const test = require("node:test");
const assert = require("node:assert/strict");
const { stripTypeScriptTypes } = require("node:module");
const fs = require("node:fs");

function load(path, deps, name) {
  const src = stripTypeScriptTypes(fs.readFileSync(path, "utf8"))
    .replace(/^import .*$/gm, "").replace(/export /g, "");
  return Function(...Object.keys(deps), src+"\nreturn "+name)(...Object.values(deps));
}

function fixture(options = {}) {
  const writes = [], calls = [], mail = [], claims = [];
  const item = { id:"row", company_id:"shop", job_id:"job", lease:"token", emergency:true,
    kind:"dispatch", sid:null, attempts:1, created_at:new Date().toISOString(), ...options.item };
  const db = {
    async rpc(name,args) {
      claims.push(args);
      return {data:claims.length===1?(options.batch?options.batch(item):[item]):[]};
    },
    from(table) {
      const filters = {};
      return {
        eq(k,v){filters[k]=v;return this}, select(){return this},
        update(v){writes.push(v);return this},
        async single(){
          if(table==="notification_outbox"){
            assert.deepEqual(filters,{company_id:"shop",id:"row",lease:"token",status:"sending"});
            return {data:options.lost?null:{id:options.savedId??"row"}};
          }
          if(table===options.rejectLookup) throw Error("offline");
          if(table==="companies") return {data:{id:"shop",oncall_phone:"primary",owner_phone:"owner",is_demo:options.demo??false,...options.shop}};
          assert.deepEqual(filters,{company_id:"shop",id:"job"});
          return {data:{id:"job",company_id:"shop",urgency:"emergency",status:"new",...options.job}};
        }
      };
    }
  };
  const run = load("src/lib/notification-outbox.ts",{
    supabaseAdmin:()=>db, getPlan:()=>({features:{}}), getJobType:()=>({label:"Leak"}),
    getTradePack:()=>({}), jobCardText:()=>"fixture", smsConfigured:()=>!options.disabled,
    trackedSms:async (...args)=>{calls.push(args);if(options.err)throw options.err;
      return options.reply??{sid:"SM1",status:options.status||"queued",errorCode:options.code}},
    escalateEmergency:async id=>{mail.push(id);if(options.err)throw options.err},
    console:{error(){}}
  },"processNotificationOutbox");
  return {run:()=>run(2,"shop","job"),writes,calls,mail,claims};
}

test("immediate work is job scoped and queued SMS retains its SID",async()=>{
  const f=fixture();await f.run();
  assert.deepEqual(f.claims,[{p_company:"shop",p_job:"job",p_limit:2}]);
  assert.equal(f.calls[0][0],"primary");
  assert.equal(f.writes[0].status,"accepted");
  assert.equal(f.writes[0].sid,"SM1");
});
for(const [status,expected] of [["sent","accepted"],["delivered","delivered"],["undelivered","exhausted"],["failed","exhausted"]]){
  test("poll "+status+" without another submission",async()=>{
    const f=fixture({item:{sid:"SM1"},status});await f.run();
    assert.deepEqual(f.calls,[["","","SM1"]]);assert.equal(f.writes[0].status,expected);
  });
}
for(const [name,options,status] of [
  ["ambiguous timeout",{err:Error()},"unknown"],
  ["API throttled",{err:{status:429}},"pending"],
  ["temporary rejection",{status:"failed",code:30003},"pending"],
  ["attempt cap",{item:{attempts:5},err:{status:429}},"exhausted"],
  ["poll timeout",{item:{sid:"SM1"},err:Error()},"accepted"],
  ["long overdue",{item:{sid:"SM1",created_at:"2000-01-01"}},"unknown"],
]){
  test(name,async()=>{const f=fixture(options);await f.run();assert.equal(f.writes[0].status,status)});
}
for(const options of [{demo:true},{job:{status:"cancelled"}},{job:{customer:{company_id:"other"}}},{job:{worker:{company_id:"other"}}}]){
  test("suppress "+JSON.stringify(options),async()=>{
    const f=fixture(options);await f.run();assert.equal(f.calls.length,0);
  });
}
test("independent email escalation with retry on SMTP failure",async()=>{
  for(const err of [null, Error()]){
    const f=fixture({item:{kind:"escalation"},err});await f.run();
    assert.deepEqual(f.mail,["job"]);assert.equal(f.calls.length,0);
    assert.equal(f.writes[0].status,err?"pending":"emailed");
  }
});
test("lost lease cannot report success",async()=>assert.rejects(fixture({lost:true}).run()));
test("unauthorized cron does no work",async()=>{
  const get=load("src/app/api/cron/notification-retries/route.ts",{
    cronAuthorized:()=>false,NextResponse:{json:(_,r)=>r},
  },"GET");
  assert.equal((await get({})).status,401);
});
test("SMS off triggers immediate escalation path without delayed stale texts",async()=>{
  const f=fixture({disabled:true});await f.run();
  assert.equal(f.calls.length,0);
  assert.equal(f.writes[0].status,"exhausted");
  assert.equal(f.claims.length,2);
});
test("only one production runner can send the requested inbox check",async()=>{
  for(const [environment,fail] of [["preview",false],["production",false],["production",true]]){
    let state="requested", sends=0;
    const db={from(){return {
      update(p){this.patch=p;return this},select(){return this},gte(){return this},
      eq(k,v){if(k==="state")this.expected=v;return this},
      async single(){if(this.patch.state)state=this.patch.state;return {data:{id:true,state,requested_at:new Date(Date.now()-5000).toISOString()}}},
      async maybeSingle(){if(this.expected!==state)return {data:null};return this.single()}
    }}};
    const check=load("src/lib/notification-check.ts",{
      supabaseAdmin:()=>db,process:{env:{VERCEL_ENV:environment}},
      sendAlertCheck:async()=>{sends++;if(fail)throw Error()}
    },"checkAlertChannel");
    const results=await Promise.allSettled([check(),check()]);
    await check();
    assert.equal(sends,environment==="production"?1:0);
    assert.equal(state,environment==="preview"?"requested":fail?"failed":"accepted");
    assert.equal(results.filter(r=>r.status==="rejected").length,fail?1:0);
  }
});

test("rejected emergency lookups release the lease with bounded retries before any provider work",async()=>{
  for(const rejectLookup of ["companies","jobs"]) {
    for(const attempts of [1,5]) {
      const f=fixture({rejectLookup,item:{kind:"escalation",attempts}});
      const status=attempts===5?"exhausted":"pending";
      assert.deepEqual(await f.run(),{[status]:1});
      assert.deepEqual([f.mail,f.calls],[[],[]]);
      assert.equal(f.writes[0].lease,null);
      assert.equal(f.writes[0].last_error,"lookup_failed");
      assert.ok(Date.parse(f.writes[0].next_attempt_at)>Date.now());
    }
  }
});

test("a stale escalation cannot email after the job loses emergency status",async()=>{
  for(const job of [{urgency:"routine"},{status:"cancelled"},{status:"done"}]){
    const f=fixture({item:{kind:"escalation"},job});
    assert.deepEqual(await f.run(),{skipped:1});
    assert.deepEqual([f.calls,f.mail],[[],[]]);
  }
});
test("an outbox response for another row cannot confirm delivery",async()=>{
  const f=fixture({item:{sid:"SM1"},status:"delivered",savedId:"different"});
  await assert.rejects(f.run(),/processing incomplete/);
  assert.deepEqual(f.calls,[["","","SM1"]]);
});

test("missing job urgency keeps an escalation pending for another check",async()=>{
  const f=fixture({item:{kind:"escalation"},job:{urgency:null}});
  assert.deepEqual(await f.run(),{pending:1});
  assert.deepEqual(f.mail,[]);
});

test("duplicate claims submit once while conflicting copies of the same row never submit",async()=>{
  const once=fixture({batch:r=>[r,{...r}]});
  assert.deepEqual(await once.run(),{accepted:1});
  assert.equal(once.calls.length,1);
  assert.equal(once.writes.length,1);
  for(const change of [{lease:"other"},{kind:"owner"},{sid:"SM2"},{emergency:false}]){
    const f=fixture({batch:r=>[r,{...r,...change}]});
    await assert.rejects(f.run(),/incomplete/);
    assert.deepEqual([f.calls,f.mail,f.writes],[[],[],[]]);
  }
});

test("bad or out-of-scope claims do not prevent valid siblings from completing",async()=>{
  for(const patch of [{job_id:"different"},{company_id:"other"},{lease:" "},{sid:""},
    {attempts:-1},{kind:"other"},{kind:"escalation",sid:"SM1"}]){
    const f=fixture({batch:r=>[{...r,id:"bad",...patch},r]});
    await assert.rejects(f.run(),/incomplete/);
    assert.equal(f.calls.length,1);
    assert.equal(f.writes.length,1);
    assert.deepEqual(f.mail,[]);
  }
});

test("mismatched shop and job reads release the lease without sending any alert",async()=>{
  for(const kind of ["dispatch","escalation"]){
    for(const change of [{shop:{id:"other"}},{shop:{is_demo:null}},{job:{id:"other"}},
      {job:{company_id:"other"}},{job:{status:"unknown"}}]){
      const f=fixture({item:{kind},...change});
      assert.deepEqual(await f.run(),{pending:1});
      assert.equal(f.writes[0].last_error,"lookup_failed");
      assert.equal(f.writes[0].lease,null);
      assert.deepEqual([f.calls,f.mail],[[],[]]);
    }
  }
});

test("untrusted timing and stale priority cannot submit a fresh dispatch",async()=>{
  for(const created_at of ["invalid",new Date(Date.now()+3600000).toISOString()]){
    const f=fixture({item:{created_at}});
    assert.deepEqual(await f.run(),{unknown:1});
    assert.equal(f.claims.length,2);
    assert.deepEqual(f.calls,[]);
  }
  const stale=fixture({job:{urgency:"routine"}});
  assert.deepEqual(await stale.run(),{pending:1});
  assert.deepEqual(stale.calls,[]);
});

test("missing provider evidence goes to manual review and retains a trustworthy identifier",async()=>{
  for(const reply of [{sid:"SM1"},{sid:"SM1",status:" "},{sid:" ",status:"delivered"},{sid:42,status:"delivered"}]){
    const f=fixture({reply});
    assert.deepEqual(await f.run(),{unknown:1});
    assert.equal(f.writes[0].sid,reply.sid==="SM1"?"SM1":null);
    assert.equal(f.claims.length,2);
    assert.equal(f.calls.length,1);
  }
});

test("alert readiness only confirms the original request after a verified claim and save",async()=>{
  for(const mode of ["expired","invalid","future","changed","wrong-claim","lost-save","ok"]){
    const requested=mode==="invalid"?"invalid":new Date(Date.now()+
      (mode==="future"?60000:mode==="expired"?-960000:-5000)).toISOString();
    let sends=0;
    const db={from(){return {
      update(p){this.patch=p;return this},select(){return this},
      eq(k,v){if(k==="requested_at")this.request=v;return this},
      async single(){
        if(!this.patch.state)return {data:{id:true,state:"requested",requested_at:requested}};
        assert.equal(this.request,requested);
        return {data:mode==="lost-save"?null:{id:true}};
      },
      async maybeSingle(){
        assert.equal(this.request,requested);
        return {data:mode==="changed"?null:{id:mode!=="wrong-claim"}};
      }
    }}};
    const check=load("src/lib/notification-check.ts",{
      supabaseAdmin:()=>db,process:{env:{VERCEL_ENV:"production"}},sendAlertCheck:async()=>{sends++}
    },"checkAlertChannel");
    if(["invalid","future","wrong-claim","lost-save"].includes(mode))await assert.rejects(check(),/Check/);
    else await check();
    assert.equal(sends,["lost-save","ok"].includes(mode)?1:0);
  }
});

test("notification retry schedule stays unique and runs every minute",()=>{
  const config=JSON.parse(fs.readFileSync("vercel.json","utf8"));
  const entries=config.crons.filter(c=>c.path==="/api/cron/notification-retries");
  assert.deepEqual(entries.map(c=>c.schedule),["* * * * *"]);
});

test("only authenticated retry ticks run the outbox and channel check once",async()=>{
  for(const [secret,header,expected] of [
    [undefined,"Bearer undefined",401],["","Bearer ",401],
    ["fixture",null,401],["fixture","Bearer other",401],["fixture","Bearer fixture",200],
  ]){
    const work=[];
    const cronAuthorized=load("src/lib/cron.ts",{process:{env:{CRON_SECRET:secret}}},"cronAuthorized");
    const get=load("src/app/api/cron/notification-retries/route.ts",{
      cronAuthorized,NextResponse:{json:(body,options)=>({body,status:options?.status??200})},
      processNotificationOutbox:async()=>{work.push("outbox");return {processed:1}},
      checkAlertChannel:async()=>{work.push("check")},
    },"GET");
    const result=await get({headers:{get:name=>name.toLowerCase()==="authorization"?header:null}});
    assert.equal(result.status,expected);
    assert.deepEqual(work,expected===200?["outbox","check"]:[]);
  }
});

test("retry failures return a generic error without replaying work",async()=>{
  for(const failure of ["outbox","check"]){
    const work=[];
    const run=async name=>{work.push(name);if(name===failure)throw Error("private fixture")};
    const get=load("src/app/api/cron/notification-retries/route.ts",{
      cronAuthorized:()=>true,NextResponse:{json:(body,options)=>({body,status:options?.status})},
      processNotificationOutbox:()=>run("outbox"),checkAlertChannel:()=>run("check"),
      console:{error(){}},
    },"GET");
    assert.deepEqual(await get({}),{status:503,body:{error:"retry unavailable"}});
    assert.deepEqual(work,failure==="outbox"?["outbox"]:["outbox","check"]);
  }
});

test("canceled or ambiguous provider replies never authorize another SMS",async()=>{
  for(const [status,code] of [["canceled",30003],["failed",[30001]],["failed"," 30003"],["undelivered","3.0003e4"]]){
    const f=fixture({status,code});await f.run();
    assert.equal(f.writes[0].status,"exhausted");
    assert.equal(f.writes[0].sid,"SM1");
    assert.equal(f.calls.length,1);
  }
  const temporary=fixture({status:"failed",code:"30001"});await temporary.run();
  assert.equal(temporary.writes[0].status,"pending");
});

test("an ambiguous SMTP receipt requires manual verification instead of a blind retry",async()=>{
  const err=Object.assign(Error(),{name:"UnconfirmedAlertReceipt"});
  const f=fixture({item:{kind:"escalation"},err});
  await f.run();
  assert.equal(f.writes[0].status,"unknown");
  assert.equal(f.writes[0].last_error,"verify_manually");
  assert.equal(f.mail.length,1);
});

test("conflicting and unrecognized dispatch receipts retain the SID and request an escalation check",async()=>{
  for(const [status,errorCode] of [["delivered",30003],["sent",30001],["queued","30003"],["delivered ",null],["unexpected",null]]){
    for(const sid of [null,"SM1"]){
      const f=fixture({item:{sid},reply:{sid:"SM1",status,errorCode}});
      assert.deepEqual(await f.run(),{unknown:1});
      assert.equal(f.writes[0].last_error,"verify_manually");
      assert.equal(f.writes[0].sid,"SM1");
      assert.equal(f.calls.length,1);
      assert.equal(f.claims.length,2);
      assert.equal(f.claims[1].p_limit,1);
    }
  }
});
test("clean in-flight receipts stay pollable and a clean delivery closes the alert",async()=>{
  for(const status of ["accepted","scheduled","queued","sending","sent","delivered"]){
    const f=fixture({reply:{sid:"SM1",status,errorCode:null}});
    await f.run();
    assert.equal(f.writes[0].status,status==="delivered"?"delivered":"accepted");
    assert.equal(f.claims.length,1);
  }
});
