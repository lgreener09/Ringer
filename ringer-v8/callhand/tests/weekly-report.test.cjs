const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

function load(path, mocks = {}, env = {}, FixedDate = Date) {
  const js = ts.transpileModule(fs.readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function("require", "exports", "process", "Date", js)(
    name => Object.hasOwn(mocks, name) ? mocks[name] : require(name), exports, {env}, FixedDate);
  return exports;
}
const calendar = load("src/lib/voice/calendar.ts");
const {reportWeek} = load("src/lib/weekly-report.ts", {"@/lib/voice/calendar": calendar});

test("weekly report uses the same closed local week for retries and handles DST", () => {
  const week = reportWeek("America/Toronto", new Date("2026-03-09T13:00:00Z"));
  assert.deepEqual(week, {periodStart:"2026-03-02", from:"2026-03-02T05:00:00.000Z", to:"2026-03-09T04:00:00.000Z"});
  assert.deepEqual(reportWeek("America/Toronto", new Date("2026-03-11T13:00:00Z")), week);
  const fall = reportWeek("America/Toronto", new Date("2026-11-02T13:00:00Z"));
  assert.equal(Date.parse(fall.to)-Date.parse(fall.from),169*3600000);
  assert.equal(reportWeek("America/Vancouver", new Date("2026-03-09T06:00:00Z")).periodStart,"2026-02-23");
});

const defaultShop = {id:"shop-one",name:"Fixture",owner_phone:"+14165550101",weekly_report:true,
  subscription_status:"active",timezone:"America/Toronto",business_hours:{}};
const fixtureCalls = [{created_at:"2026-12-15T12:00:00Z"}];
const fixtureJobs = [{urgency:"emergency",source:"email",status:"scheduled",scheduled_start:"2026-12-23T12:00:00Z"}];

function harness(options = {}) {
  let queries=[], claims=[], sends=[], writes=[], reservations=new Map();
  const db = {
    from(table) {
      const filters={};
      const q={
        select(fields, opts){if(!this.patch){this.countOpt=opts;this.fields=fields;} return this;},
        eq(k,v){filters[k]=v;return this;},
        gte(k,v){filters[k+":gte"]=v;return this;},
        lt(k,v){filters[k+":lt"]=v;return this;},
        update(patch){this.patch=patch;return this;},
        async maybeSingle(){
          assert.equal(table,"weekly_report_deliveries");
          writes.push({patch:this.patch,filters:{...filters}});
          if(options.writeError) return {data:null,error:Error()};
          const key=filters.company_id+"|"+filters.period_start;
          assert.equal(filters.state,"sending");
          if(reservations.get(key)!=="sending") return {data:null,error:null};
          reservations.set(key,this.patch.state);
          return {data:{company_id:filters.company_id},error:null};
        },
        then(resolve,reject){
          try{
            queries.push({table,filters:{...filters},countOpt:this.countOpt});
            const rows=table==="companies"?(options.shops??[defaultShop]):
              table==="calls"?(options.calls??fixtureCalls):(options.jobs??fixtureJobs);
            resolve({data:rows,count:options.partial===table?rows.length+1:rows.length,
              error:options.queryError===table?Error():null});
          }catch(e){reject(e);}
        }
      };
      return q;
    },
    async rpc(name,args){
      assert.equal(name,"reserve_weekly_report");
      claims.push(args);
      if(options.claimError) return {data:null,error:Error()};
      if(options.ineligible) return {data:false,error:null};
      const key=args.p_company_id+"|"+args.p_period_start;
      if(reservations.has(key)) return {data:false,error:null};
      reservations.set(key,"sending");
      return {data:true,error:null};
    }
  };
  class FixedDate extends Date {
    constructor(...args){super(...(args.length?args:["2026-12-21T13:00:00Z"]));}
  }
  const {GET}=load("src/app/api/cron/weekly-report/route.ts",{
    "next/server":{NextResponse:{json:(body,{status=200}={})=>({body,status})}},
    "@/lib/supabase/admin":{supabaseAdmin:()=>db},
    "@/lib/cron":{cronAuthorized:()=>options.authorized!==false,cronProductionMessagingAllowed:()=> (options.environment??"production")==="production" && options.deployment!=="sandbox"},
    "@/lib/hours":{isAfterHours:()=>true},
    "@/lib/plans":{isServiceActive:s=>["active","pilot","trialing","past_due"].includes(s)},
    "@/lib/notify":{smsConfigured:()=>options.configured!==false,
      trackedSms:async (...args)=>{sends.push(args);if(options.providerError)throw Error();return options.provider??{sid:"SM-fixture",status:"queued"};}},
    "@/lib/env":{APP_NAME:"RINGER"},
    "@/lib/weekly-report":{reportWeek}
  },{VERCEL_ENV:options.environment??"production",RINGER_DEPLOYMENT_ENV:options.deployment,NEXT_PUBLIC_APP_URL:"https://example.test"},FixedDate);
  return {run:()=>GET({}),queries,claims,sends,writes,reservations};
}

test("weekly report blocks unauthorized, preview, sandbox flags and unconfigured provider before database work",async()=>{
  for(const [options,status] of [[{authorized:false},401],[{environment:"preview"},200],[{deployment:"sandbox"},200],[{configured:false},503]]){
    const h=harness(options);assert.equal((await h.run()).status,status);
    assert.equal(h.queries.length,0);assert.equal(h.claims.length,0);assert.equal(h.sends.length,0);
  }
});
test("weekly report scopes both data queries, counts actual facts, and records only provider acceptance",async()=>{
  const h=harness();const r=await h.run();assert.equal(r.status,200);assert.equal(r.body.accepted,1);
  assert.equal(h.sends.length,1);assert.equal(h.sends[0][0],defaultShop.owner_phone);
  assert.match(h.sends[0][1],/1 call recorded.*1 job with appointments.*1 emergency request/);
  assert.doesNotMatch(h.sends[0][1],/sent to on-call|calls answered/);
  for(const q of h.queries.filter(q=>q.table!=="companies")){
    assert.equal(q.filters.company_id,defaultShop.id);
    assert.equal(q.filters["created_at:gte"],"2026-12-14T05:00:00.000Z");
    assert.equal(q.filters["created_at:lt"],"2026-12-21T05:00:00.000Z");
    assert.equal(q.countOpt.count,"exact");
  }
  assert.deepEqual(h.claims[0],{p_company_id:defaultShop.id,p_period_start:"2026-12-14",p_owner_phone:defaultShop.owner_phone});
  assert.equal(h.writes[0].patch.state,"accepted");
  assert.equal(h.writes[0].patch.provider_sid,"SM-fixture");
});
test("two overlapping weekly reports and an additional replay submit only once",async()=>{
  const h=harness();const r=await Promise.all([h.run(),h.run(),h.run()]);
  assert.equal(r.reduce((sum,x)=>sum+x.body.accepted,0),1);
  assert.equal(r.reduce((sum,x)=>sum+x.body.suppressed,0),2);
  assert.equal(h.sends.length,1);assert.equal(h.writes.length,1);
});
test("incomplete lists or lookup failures do not reserve or submit reports",async()=>{
  for(const table of ["companies","calls","jobs"]){
    for(const option of ["partial","queryError"]){
      const h=harness({[option]:table});assert.equal((await h.run()).status,503);
      assert.equal(h.claims.length,0);assert.equal(h.sends.length,0);
    }
  }
});
test("claim error or changed eligibility never sends",async()=>{
  for(const [options,status] of [[{claimError:true},503],[{ineligible:true},200]]){
    const h=harness(options);assert.equal((await h.run()).status,status);assert.equal(h.sends.length,0);
  }
});
test("ambiguous or rejected provider response is never counted or retried",async()=>{
  for(const [options,state] of [[{providerError:true},"unknown"],[{provider:{sid:"SM-fixture",status:"failed"}},"failed"],[{provider:{status:"queued"}},"unknown"]]){
    const h=harness(options);const r=await h.run();
    assert.equal(r.status,503);assert.equal(r.body.accepted,0);assert.equal(r.body.unconfirmed,1);
    assert.equal(h.writes[0].patch.state,state);
    assert.equal((await h.run()).body.suppressed,1);assert.equal(h.sends.length,1);
  }
});
test("lost outcome write fails closed and later replay does not re-submit",async()=>{
  const h=harness({writeError:true});const r=await h.run();
  assert.equal(r.status,503);assert.equal(r.body.accepted,0);assert.equal(r.body.failed,1);
  assert.equal((await h.run()).body.suppressed,1);assert.equal(h.sends.length,1);
});
test("disabled, inactive and empty tenants receive no report; tenant claims independent",async()=>{
  const shops=[defaultShop,{...defaultShop,id:"shop-two",owner_phone:"+14165550102"},
    {...defaultShop,id:"disabled",weekly_report:false},{...defaultShop,id:"inactive",subscription_status:"canceled"}];
  const h=harness({shops});assert.equal((await h.run()).body.accepted,2);
  assert.deepEqual(h.claims.map(c=>c.p_company_id),["shop-one","shop-two"]);
  const empty=harness({calls:[],jobs:[]});assert.equal((await empty.run()).status,200);assert.equal(empty.sends.length,0);
});
