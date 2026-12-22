const test = require("node:test");
const assert = require("node:assert/strict");
const { stripTypeScriptTypes } = require("node:module");
const fs = require("node:fs");

function load(file, name, deps) {
  const src = stripTypeScriptTypes(fs.readFileSync("src/lib/" + file + ".ts", "utf8"))
    .replace(/^import .*$/gm, "").replace(/export /g, "");
  return Function(...Object.keys(deps), src + "\nreturn " + name)(...Object.values(deps));
}

// One shared synthetic shop. Model the two database triggers needed by this
// journey. Real trigger behaviour is tested separately in PostgreSQL.
function journey({ sms = true, receipt = "delivered", mailAccepted = true } = {}) {
  const shop = {id:"fixture", name:"Fixture Plumbing", is_demo:false, owner_phone:"+14165550120"};
  const intake = {voiceJobId:"visit", source:"call", urgency:"emergency",
    customerName:"Test Caller", customerPhone:"+14165550121", summary:"Synthetic leak"};
  const queue = [], crew = [], emails = [], customer = [], ledger = [], errors = [];
  let person, job;
  function enqueue(kind) {
    queue.push({id:kind, kind, job_id:job.id, company_id:job.company_id,
      emergency:job.urgency==="emergency", status:"pending", created_at:new Date().toISOString(),
      attempts:0, sid:null});
  }
  const db = {
    async rpc(name, args) {
      assert.equal(name, "claim_notification_outbox");
      assert.equal(args.p_company, shop.id);
      assert.equal(args.p_job, job.id);
      const ready = queue.filter(r=>r.status==="pending").slice(0,args.p_limit);
      for (const row of ready) {
        row.status = "sending";
        row.lease = row.id + "-" + (++row.attempts);
      }
      return {data:structuredClone(ready)};
    },
    from(table) {
      const filters = {}, lists = {};
      let insert, patch;
      return {
        eq(k,v){
          filters[k]=v;
          if(table==="customer_texts" && k==="to_number"){
            assert.equal(filters.company_id,shop.id);
            return {count:ledger.filter(r=>r.to_number===v && r.company_id===shop.id).length};
          }
          return this;
        }, in(k,v){lists[k]=v;return this},
        select(){return this}, order(){return this},
        limit(n){
          if(table!=="notification_outbox") return this;
          const rows = queue.map(row=>({...row,jobs:job})).filter(row=>{
            const value = k=>k.startsWith("jobs.") ? job[k.slice(5)] : row[k];
            return Object.entries(filters).every(([k,v])=>value(k)===v) &&
              Object.entries(lists).every(([k,vs])=>vs.includes(value(k)));
          });
          return {data:rows.slice(0,n)};
        },
        insert(v){
          if(table==="customer_texts"){ledger.push(v);return {error:null}}
          insert=v;return this;
        },
        update(v){patch=v;return this},
        async maybeSingle(){
          assert.ok(["customers","workers"].includes(table));
          assert.equal(filters.company_id,shop.id);
          return {data:null};
        },
        async single(){
          if(table==="customers"){person={...insert,id:"caller"};return {data:person}}
          if(table==="companies"){assert.equal(filters.id,shop.id);return {data:shop}}
          if(table==="jobs" && insert){
            assert.equal(insert.customer_id,person.id);
            job={...insert,customer:person,worker:null};
            if(job.queue_alerts) enqueue("dispatch");
            return {data:{id:job.id}};
          }
          if(table==="jobs"){
            assert.deepEqual(filters,{company_id:shop.id,id:job.id});
            return {data:job};
          }
          assert.equal(table,"notification_outbox");
          const row = queue.find(r=>Object.entries(filters).every(([k,v])=>r[k]===v));
          assert.ok(row);
          Object.assign(row,patch);
          if(row.kind==="dispatch" && ["unknown","exhausted"].includes(row.status)) enqueue("escalation");
          return {data:{id:row.id}};
        }
      };
    }
  };
  const deps = {supabaseAdmin:()=>db, supabaseServer:async()=>db, console:{error:(...args)=>errors.push(args)},
    getTradePack:()=>({}), getJobType:()=>({id:"leak",label:"Leak"}), getPlan:()=>({features:{customerTexts:true}}),
    smsConfigured:()=>sms, jobCardText:({id})=>"Fixture job "+id,
    sendSms:async(to,body)=>{customer.push({to,body});return "accepted"},
    trackedSms:async(to,body,sid)=>{crew.push({to,body,sid});return {sid:"SMfixture",status:receipt}},
    env:key=>key==="EMERGENCY_ALERT_EMAIL"?"alerts@example.invalid":"fixture@example.invalid",
    process:{env:{}}, nodemailer:{createTransport:()=>({sendMail:async msg=>{
      emails.push(msg);
      return {accepted:mailAccepted?[msg.to]:[],rejected:[]};
    }})}};
  deps.escalateEmergency = load("founder-email","escalateEmergency",deps);
  deps.processNotificationOutbox = load("notification-outbox","processNotificationOutbox",deps);
  deps.sendCustomerText = load("customer-texts","sendCustomerText",deps);
  const create = load("jobs","createJobFromIntake",deps);
  const checks = load("dashboard/data","emergencyDeliveryChecks",deps);
  return {shop,intake,crew,emails,customer,ledger,queue,errors,
    start:()=>create(shop,intake), repeat:()=>deps.processNotificationOutbox(2,shop.id,job.id),
    warnings:(company=shop)=>checks({company}), close:()=>{job.status="done"}};
}

test("emergency intake routes crew and homeowner separately and a worker replay sends nothing",async()=>{
  const f=journey();
  const result=await f.start();
  assert.equal(result.jobId,f.intake.voiceJobId);
  assert.equal(result.start,null);
  assert.deepEqual(f.queue.map(r=>r.status),["delivered"]);
  assert.deepEqual(await f.warnings(),[]);
  await f.repeat();
  assert.deepEqual(f.crew,[{to:f.shop.owner_phone,body:"Fixture job visit",sid:null}]);
  assert.deepEqual(f.customer.map(m=>m.to),[f.intake.customerPhone]);
  assert.deepEqual(f.ledger.map(r=>[r.kind,r.job_id]),[["emergency_ack",result.jobId]]);
  assert.deepEqual(f.emails,[]);
  assert.deepEqual(f.errors,[]);
});

for (const mailAccepted of [true,false]) {
  test("SMS disabled keeps the emergency visible after "+(mailAccepted?"accepted":"uncertain")+" email",async()=>{
    const f=journey({sms:false,mailAccepted});
    const {jobId}=await f.start();
    assert.deepEqual(f.queue.map(r=>r.status),["exhausted",mailAccepted?"emailed":"unknown"]);
    assert.deepEqual(await f.warnings(),[jobId]);
    assert.deepEqual(await f.warnings({id:"other"}),[]);
    await f.repeat();
    assert.equal(f.emails.length,1);
    assert.equal(f.emails[0].to,"alerts@example.invalid");
    assert.ok(f.emails[0].text.includes(jobId));
    assert.ok(!f.emails[0].text.includes(f.intake.customerPhone));
    assert.deepEqual([...f.crew,...f.customer,...f.ledger],[]);
    f.close();
    assert.deepEqual(await f.warnings(),[]);
  });
}

test("unrecognized crew receipt preserves the original SID and triggers one fallback without another dispatch",async()=>{
  const f=journey({receipt:"unconfirmed"});
  const {jobId}=await f.start();
  await f.repeat();
  assert.deepEqual(f.queue.map(r=>r.status),["unknown","emailed"]);
  assert.equal(f.queue[0].sid,"SMfixture");
  assert.equal(f.crew.length,1);
  assert.equal(f.customer.length,1);
  assert.equal(f.emails.length,1);
  assert.deepEqual(await f.warnings(),[jobId]);
});
