// Run with Node 24 from the callhand directory. No network, credentials or database required.
const test = require("node:test");
const assert = require("node:assert/strict");
const { stripTypeScriptTypes } = require("node:module");
const fs = require("node:fs");
const crypto = require("node:crypto");

// Exercise the source functions with the Supabase and calendar boundaries replaced.
function load(path, scope, exports) {
  const src = stripTypeScriptTypes(fs.readFileSync("src/lib/" + path + ".ts", "utf8"))
    .replace(/^import .*$/gm, "").replace(/export /g, "");
  return Function(...Object.keys(scope), src + "\nreturn {" + exports + "} ")(...Object.values(scope));
}
const identity = load("voice/identity", {
  createHmac: crypto.createHmac, process: {env: {VAPI_SERVER_SECRET: "test-only"}}
}, "bookingCode, digitsFor, normalizedName, phoneKey, phoneVariants");
const {shopCalendar} = load("voice/calendar", {}, "shopCalendar");
const caller = "+14165550123", shop = { id:"a", is_demo:true, timezone:"America/Toronto" };
const now = new Date("2026-12-16T19:00:00Z"), slot = "2026-12-18T15:00:00.000Z";
function fixture(config = {}) {
  const customers = [{id:"one",name:"Liam",phone:"(416) 555-0123",company_id:"a"}];
  const job = {id:"j1",source:"call",status:"scheduled",urgency:"routine",company_id:"a",customer_id:"one",
    scheduled_start:config.start || "2026-12-17T19:00:00.000Z",scheduled_end:config.end || "2026-12-17T20:30:00.000Z"};
  const jobs = config.empty ? [] : [job];
  const db = {from(table) {
    const rows = table === "customers" ? customers : table === "jobs" ? jobs : [];
    let data = rows.slice(), patch, conflict=false;
    return {
      select(){return this}, order(){return this}, limit(){return this}, upsert(){return {}},
      eq(k,v){data=data.filter(row=>row[k]===v);return this},
      in(k,v){data=data.filter(row=>v.includes(row[k]));return this},
      insert(row){
        if(config.empty && table==="jobs" && jobs.some(j=>j.scheduled_start===row.scheduled_start)){
          conflict=true;return this;
        }
        const result={id:"two",...row}; rows.push(result);data=[result];return this},
      update(row){patch=row;return this},
      single(){return conflict?{error:{code:"23P01"}}:{data:data[0]}},
      maybeSingle(){if(patch && config.writeError)return {error:config.writeError};if(data.length===1) Object.assign(data[0],patch);return {data:data[0]}},
      then(resolve){resolve({data})}
    };
  }};
  const deps = {...identity, shopCalendar, supabaseAdmin:()=>db, getPlan:()=>({features:{booking:true}}),
    getTradePack:()=>({}),getJobType:()=>({label:"Drain"}),formatLocal:t=>t,
    findOpenSlots:async(_company,_duration,opts={})=> (config.slots || [slot])
      .filter(start=> !opts.before || Date.parse(start)<Date.parse(opts.before))
      .filter(start=> !opts.after || Date.parse(start)>Date.parse(opts.after))
      .slice(0,opts.max || 3).map(start=>({start,label:"Open"}))};
  const {manageVisit}=load("voice/returning",deps,"manageVisit");
  const {upsertCustomer}=load("jobs",deps,"upsertCustomer");
  const code=identity.bookingCode("a","j1",caller);
  const call=(args={},speech="",company=shop,phone=caller,id="call",at=now)=>manageVisit(company,
    {name:"liam",code,action:"lookup",...args},phone,id,Array.isArray(speech)?speech:[{role:"user",message:speech}],at);
  return {job,customers,call,upsertCustomer,jobs,deps};
}
test("shared number separates names, reuses formatted variants",async()=>{
  const {customers,upsertCustomer}=fixture();
  assert.equal(await upsertCustomer("a",{name:"  LIAM ",phone:caller},true),"one");
  assert.equal(await upsertCustomer("a",{name:"Dan",phone:caller},true),"two");
  assert.equal(await upsertCustomer("a",{name:"dan",phone:"416-555-0123"},true),"two");
  assert.equal(await upsertCustomer("a",{name:"Other",phone:caller}),"two");
  assert.deepEqual(customers.map(c=>c.name),["Liam","Dan"]);
});
test("tenant, phone, name, reference and demo boundaries",async()=>{
  const {call}=fixture();
  assert.match(await call(),/Thursday, December 17, at 2 PM/);
  assert.match(await call({action:"repeat_issue"}),/Drain/);
  for(const value of [await call({name:"Dan"}),await call({code:"123"}),await call({},"",{...shop,id:"b"}),
    await call({},"",shop,"anonymous"),await call({},"",shop,"+14165550124"),await call({},"",{...shop,is_demo:false})])
    assert.match(value,/couldn't verify/);
});
test("move preserves duration and requires the same call and an offered slot",async()=>{
  const {call,job}=fixture(), args={action:"move",slot};
  const availability=await call({action:"options",day:"2026-12-18"});
  assert.match(availability,/One matching opening: Friday, December 18, at 10 AM/);
  assert.doesNotMatch(availability,/Should I move/);
  assert.equal(job.scheduled_start,"2026-12-17T19:00:00.000Z");
  const result=await call(args);
  const question=result.split('"')[1];
  assert.match(question,/Thursday, December 17, at 2 PM.*Friday, December 18, at 10 AM/);
  assert.doesNotMatch(question,/move [0-9]/);
  assert.match(await call({...args,slot:"2026-12-18T16:00:00.000Z"}),/unavailable/);
  const commit={...args,commit:true};
  const turns=[{role:"tool_call_result",result},{role:"bot",message:question},{role:"user",message:"Yes."}];
  assert.match(await call(commit,"yes"),/No change/);
  assert.match(await call(commit,turns,shop,caller,"other"),/No change/);
  assert.match(await call(commit,turns,shop,caller,"call",new Date(+now+120000)),/No change/);
  assert.match(await call(commit,turns),/moved/);
  assert.equal(job.scheduled_end,"2026-12-18T16:30:00.000Z");
  assert.match(await call(commit,turns),/different opening/);
});
test("no, corrections, wrong time and unrelated confirmations never move a visit",async()=>{
  const {call,job}=fixture(),args={action:"move",slot};
  const result=await call(args), question=result.split('"')[1];
  for (const [q,answer] of [[question,"No"],[question,"Yes, but at four"],[question,"Yes?"],[question.replace("10 AM","9 AM"),"yes"],["Is this your phone?","yes"]]){
    const turns=[{role:"tool",content:result},{role:"assistant",content:q},{role:"user",content:answer}];
    assert.match(await call({...args,commit:true},turns),/No change/);
  }
  assert.equal(job.scheduled_start,"2026-12-17T19:00:00.000Z");
  const spoken=question;
  assert.match(await call({...args,commit:true},[{role:"tool",content:result},{role:"assistant",content:spoken},{role:"user",content:"Yep, please!"}]),/moved/);
});
function cancellationTurns(result) {
  const request=result.slice("No change yet. ".length,result.indexOf(" Wait for a new reply."));
  return [{role:"tool_call_result",result},{role:"bot",message:request},{role:"user",message:result.split('"')[1]}];
}
test("cancellation needs caller speech and cannot be repeated",async()=>{
  const {call,job}=fixture(),args={action:"cancel"};
  const turns=cancellationTurns(await call(args));
  assert.match(await call({...args,commit:true},"no"),/No change/);
  assert.equal(job.status,"scheduled");
  assert.match(await call({...args,commit:true},turns[2].message),/No change/);
  assert.match(await call({...args,commit:true},turns),/cancelled/);
  assert.match(await call(args),/cannot be changed/);
});
test("never change emergency, dispatched or past jobs",async()=>{
  for(const change of [{urgency:"emergency"},{status:"dispatched"},{scheduled_start:"2026-12-01T10:00Z"}]){
    const {job,call}=fixture();Object.assign(job,change);
    assert.match(await call({action:"cancel"}),/cannot be changed/);
  }
});

test("spoken dates are stable across ordinal days and Toronto timezone",()=>{
  const {spokenDate}=load("voice/returning",{},"spokenDate");
  const cases=[
    ["2026-12-21T16:00:00Z","Monday, December 21, at 11 AM"],
    ["2026-12-24T13:00:00Z","Thursday, December 24, at 8 AM"],
    ["2026-12-01T15:30:00Z","Tuesday, December 1, at 10:30 AM"],
    ["2026-07-21T15:00:00Z","Tuesday, July 21, at 11 AM"],
  ];
  for(const [iso,expected] of cases) assert.equal(spokenDate(iso,"America/Toronto"),expected);
});
test("earlier and later offers respect existing appointment time",async()=>{
  const {call}=fixture();
  const earlier=await call({action:"options",day:"2026-12-18",direction:"earlier"});
  assert.match(earlier,/No matching time/);
  const later=await call({action:"options",day:"2026-12-18",direction:"later"});
  assert.match(later,/Friday, December 18/);
});

test("same_day resolves the verified appointment date without guessing",async()=>{
  const {call}=fixture();
  const answer=await call({action:"options",day:"same_day",direction:"earlier"});
  assert.match(answer,/No matching time/);
  assert.doesNotMatch(answer,/Friday the eighteenth/);
});
test("caller-facing verification and cancellation do not announce demo mode",async()=>{
  const {call}=fixture();
  const lookup=await call();
  const cancel=await call({action:"cancel"});
  assert.match(lookup,/Verified appointment/);
  assert.doesNotMatch(lookup,/demo/i);
  assert.doesNotMatch(cancel,/demo/i);
});

test("real Monday booking: same-day earlier offers only earlier slots and refusal preserves booking",async()=>{
  const original="2026-12-21T16:00:00.000Z";
  const early="2026-12-21T13:00:00.000Z";
  const late="2026-12-21T18:00:00.000Z";
  const {call,job}=fixture({start:original,end:"2026-12-21T17:30:00.000Z",slots:[early,late]});
  const offer=await call({action:"options",day:"same_day",direction:"earlier"});
  assert.match(offer,/Monday, December 21, at 8 AM/);
  assert.doesNotMatch(offer,/1 PM/);
  assert.match(await call({action:"move",slot:early,commit:true},"No, keep my appointment"),/No change/);
  assert.equal(job.scheduled_start,original);
  const later=await call({action:"options",day:"same_day",direction:"later"});
  assert.match(later,/Monday, December 21, at 1 PM/);
  assert.doesNotMatch(later,/8 AM/);
});

test("earlier options search beyond later slots, and exact later opening can be proposed",async()=>{
  const original="2026-12-21T16:00:00.000Z";
  const later1="2026-12-21T18:00:00.000Z";
  const later2="2026-12-21T19:00:00.000Z";
  const later3="2026-12-21T20:00:00.000Z";
  const earlier="2026-12-21T14:00:00.000Z";
  const {call}=fixture({start:original,end:"2026-12-21T17:30:00.000Z",
    slots:[later1,later2,later3,earlier]});
  const result=await call({action:"options",day:"same_day",direction:"earlier"});
  assert.match(result,/Monday, December 21, at 9 AM/);
  assert.doesNotMatch(result,/1 PM/);
  assert.match(await call({action:"move",slot:later3}),/Monday, December 21, at 3 PM/);
});

test("a refusal ends a proposed change without another date or confirmation prompt", async()=>{
  for (const action of ["move","cancel"]) {
    const {call,job}=fixture();
    for (const speech of ["No, keep my original appointment.", "No thanks!", "Never mind"]) {
      const answer=await call({action,slot,commit:true},speech);
      assert.match(answer,/original appointment is unchanged/);
      assert.doesNotMatch(answer,/December|confirmation|\?/);
    }
    assert.equal(job.status,"scheduled");
    assert.equal(job.scheduled_start,"2026-12-17T19:00:00.000Z");
  }
});
test("a cancellation phrase repeated as a question leaves the visit alone",async()=>{
  const {call,job}=fixture();
  const turns=cancellationTurns(await call({action:"cancel"}));
  turns[2].message+="?";
  assert.match(await call({action:"cancel",commit:true},turns),/No change/);
  assert.equal(job.status,"scheduled");
});

function availability() {
  const searches=[];
  const source=stripTypeScriptTypes(fs.readFileSync("src/app/api/voice/vapi/route.ts","utf8"))
    .replace(/^import .*$/gm,"").replace(/export /g,"");
  const deps={
    getTradePack:()=>({}),getJobType:()=>({duration_minutes:60}),
    shopCalendar:()=>({days:[{key:"2026-12-20"},{key:"2026-12-21"}],monday:1}),
    formatInTimeZone:require("date-fns-tz").formatInTimeZone,
    findOpenSlots:async(c,d,opts)=>{
      searches.push(opts);
      return [8,9,10,11,13,14].slice(0,opts.onePerDay===false?opts.max:1).map(h=>({
        start:"2026-12-21T"+(h+5)+":00:00.000Z", label:h+" local"
      }));
    }
  };
  const run=Function(...Object.keys(deps),source+"\nreturn runTool")(...Object.values(deps));
  return {searches,ask:(local_time,day="tomorrow",period)=>run(shop,"check_availability",{day,local_time,period},{})};
}
test("new caller corrections select the exact Toronto time instead of the first opening",async()=>{
  const {ask,searches}=availability();
  assert.match(await ask("10:00"),/10 local/);
  const corrected=await ask("11:00");
  assert.match(corrected,/11 local = 2026-12-21T16:00/);
  assert.doesNotMatch(corrected,/10 local|8 local/);
  assert.equal(searches[1].firstDay,1);
  assert.equal(searches[1].days,1);
  assert.equal(searches[1].onePerDay,false);
  assert.match(await ask(),/8 local/);
});
test("a busy requested time returns only nearby alternatives without claiming a booking",async()=>{
  const {ask}=availability();
  const result=await ask("12:00");
  assert.match(result,/unavailable.*11 local.*13 local/);
  assert.doesNotMatch(result,/14 local|8 local|Booked/);
});
test("conflicting clock and period or missing day require clarification before searching",async()=>{
  const {ask,searches}=availability();
  for(const args of [["11:00","tomorrow","afternoon"],["13:00","tomorrow","morning"],["09:00",""],["10:00","next_week"],["25:00"],["noon"]]){
    assert.match(await ask(...args),/Clarify/);
  }
  assert.deepEqual(searches,[]);
});

test("same-day move reads one Toronto date, checks both times and confirms just the new time",async()=>{
  const next="2026-12-21T20:00:00.000Z";
  const {call,job}=fixture({start:"2026-12-21T16:00:00.000Z",end:"2026-12-21T17:30:00.000Z",slots:[next]});
  const args={action:"move",slot:next};
  const result=await call(args);
  const question=result.split('"')[1];
  assert.equal(question,"Should I move your appointment from 11 AM to Monday, December 21, at 3 PM?");
  const commit=q=>call({...args,commit:true},[{role:"tool",content:result},
    {role:"assistant",content:q},{role:"user",content:"Yes, please."}]);
  assert.match(await commit(question.replace("11 AM","9 AM")),/No change/);
  assert.match(await commit(question.replace("3 PM","4 PM")),/No change/);
  assert.equal(await commit(question),"Appointment moved to 3 PM.");
  assert.equal(job.scheduled_start,next);
});

test("voice search checks real Toronto slots and avoids the occupied requested hour",async()=>{
  const tz=require("date-fns-tz");
  const calendar={from(){return this},select(){return this},eq(){return this},in(){return this},gte(){return this},
    lte(){return {count:1,data:[{id:"occupied",scheduled_start:"2026-12-21T16:00Z",scheduled_end:"2026-12-21T17:00Z"}]}}};
  const {findOpenSlots}=load("scheduling",{...tz,...require("date-fns"),shopCalendar,supabaseAdmin:()=>calendar},"findOpenSlots");
  const deps={...tz,findOpenSlots,shopCalendar,getTradePack:()=>({}),getJobType:()=>({duration_minutes:60}),
    Date:class extends Date{constructor(...args){super(...(args.length?args:["2026-12-20T16:00:00Z"]))}}};
  const body=stripTypeScriptTypes(fs.readFileSync("src/app/api/voice/vapi/route.ts","utf8"))
    .replace(/^import .*$/gm,"").replace(/export /g,"");
  const run=Function(...Object.keys(deps),body+"\nreturn runTool")(...Object.values(deps));
  const ask=local_time=>run({...shop,business_hours:{mon:["08:00","17:00"]}},"check_availability",{day:"tomorrow",local_time},{});
  const blocked=await ask("11:00");
  assert.match(blocked,/unavailable.*10:00 AM.*12:00 PM/);
  assert.doesNotMatch(blocked,/11:00 AM/);
  assert.match(await ask("15:00"),/Requested opening found.*3:00 PM/);
});

test("shops without visit management receive explicit change guidance and no lookup tool",()=>{
  const {buildAssistant}=load("voice/assistant",{
    getTradePack:()=>({label:"Plumbing"}),getPlan:()=>({features:{booking:true}}),
    packToPrompt:()=>"",profileToPrompt:()=>"",shopCalendar,envOr:(_,fallback)=>fallback,
    returningInstructions:"Verified flow",returningTool:{function:{name:"manage_visit"}}
  },"buildAssistant");
  for(const [is_demo,callerNumber,throttled,enabled] of [
    [false,caller,false,false],[true,undefined,false,false],[true,caller,true,false],[true,caller,false,true]
  ]){
    const {model,firstMessage}=buildAssistant({...shop,name:"Fixture",is_demo},{callerNumber,throttled});
    assert.match(firstMessage,/AI receptionist.*recorded so the shop can review your request/);
    const instructions=model.messages[0].content;
    assert.match(instructions,/objects to recording, stop intake/);
    assert.match(instructions,/Never reuse the earlier date or slot/);
    assert.equal(model.tools.some(t=>t.function?.name==="manage_visit"),enabled);
    if(!enabled)assert.match(instructions,/Do not create a duplicate booking/);
    else assert.match(instructions,/Verified flow/);
    const search=model.tools.find(t=>t.function?.name==="check_availability");
    if(!throttled)assert.equal(search.function.parameters.properties.local_time.type,"string");
    else assert.equal(search,undefined);
  }
});

test("an old cancellation reply cannot apply to a changed visit or another call",async()=>{
  const {job,call}=fixture();
  const turns=cancellationTurns(await call({action:"cancel"}));
  const commit={action:"cancel",commit:true};
  assert.match(await call(commit,turns,shop,caller,"other"),/No change/);
  assert.match(await call(commit,turns,shop,caller,"call",new Date(+now+120000)),/No change/);
  job.scheduled_end="2026-12-17T21:00:00.000Z";
  assert.match(await call(commit,turns),/No change/);
  assert.equal(job.status,"scheduled");
});
test("wrong readbacks and intervening turns never authorize cancellation",async()=>{
  const {job,call}=fixture(),commit={action:"cancel",commit:true};
  const [tool,bot,user]=cancellationTurns(await call({action:"cancel"}));
  for(const messages of [[bot,user],[tool,{...bot,message:bot.message.replace("2 PM","3 PM")},user],
      [tool,bot,{role:"user",message:"wait"},user],[tool,bot,user,{role:"tool",content:"lookup"}]]){
    assert.match(await call(commit,messages),/No change/);
  }
  assert.equal(job.status,"scheduled");
  const messages=[{role:"tool",content:tool.result},{role:"assistant",content:bot.message.replaceAll('"',"")},
    {role:"user",content:user.message+"."}];
  assert.match(await call(commit,messages,shop,caller,"call",new Date(+now+60000)),/cancelled/);
});

test("a conflicting move cannot claim success or alter the original interval",async()=>{
  const {call,job}=fixture({writeError:{code:"23P01"}});
  const args={action:"move",slot}, before={...job};
  const result=await call(args);
  const turns=[{role:"tool",result},{role:"assistant",content:result.split('"')[1]},{role:"user",content:"yes"}];
  assert.match(await call({...args,commit:true},turns),/just taken.*unchanged/);
  assert.deepEqual(job,before);
});

test("same-day alternatives exclude the existing time and equivalent offsets",async()=>{
  const {call}=fixture({slots:["2026-12-17T14:00:00-05:00","2026-12-17T20:00:00.000Z",
    "2026-12-17T15:00:00-05:00","2026-12-17T21:00:00.000Z"]});
  const answer=await call({action:"options",day:"same_day"});
  assert.doesNotMatch(answer,/2 PM|15:00:00-05:00/);
  assert.match(answer,/3 PM.*4 PM/);
});

test("both Toronto repeated-hour visits require shop verification before a spoken change",async()=>{
  for(const offset of ["-04:00","-05:00"]){
    const {call,job}=fixture({start:"2027-11-07T01:30:00"+offset,end:"2027-11-07T08:30:00Z"});
    for(const action of ["lookup","cancel","move","options"])
      assert.match(await call({action,slot}),/hour occurs twice/);
    assert.equal(job.status,"scheduled");
  }
  const {call}=fixture({start:"2027-11-07T02:30:00-05:00",end:"2027-11-07T08:30:00Z"});
  assert.match(await call(),/Verified appointment.*2:30 AM/);
});

test("partial and mixed receipts never authorize a cancellation or move",async()=>{
  for(const action of ["cancel","move"]){
    const {call,job}=fixture(), before={...job};
    const result=await call({action,slot});
    const turns=action==="cancel"?cancellationTurns(result):
      [{role:"tool",result},{role:"bot",message:result.split('"')[1]},{role:"user",message:"yes"}];
    for(const invalid of [result+"9","move-ref=extra "+result,result.replace("-ref=","-ref=0")]){
      assert.match(await call({action,slot,commit:true},[{...turns[0],result:invalid},...turns.slice(1)]),/No change/);
      assert.deepEqual(job,before);
    }
  }
});

test("a verified time-only question answers without a date or move proposal",async()=>{
  const {call,job}=fixture(), before={...job};
  assert.equal(await call({time_only:true}),"Verified appointment: 2 PM.");
  assert.match(await call({time_only:true,code:"bad"}),/couldn't verify/);
  assert.match(await call(),/Thursday, December 17/);
  assert.deepEqual(job,before);
});

test("a corrected returning caller time can select a later opening beyond the first four",async()=>{
  const slots=[13,14,15,16,17,18].map(h=>"2026-12-18T"+h+":00:00.000Z");
  const {call,job}=fixture({slots}), before={...job};
  const ask=local_time=>call({action:"options",day:"2026-12-18",local_time});
  assert.match(await call({action:"options",day:"tomorrow",local_time:"10:00"}),/No matching time/);
  assert.match(await ask("10:00"),/10 AM/);
  const corrected=await ask("13:00");
  assert.match(corrected,/Friday, December 18, at 1 PM = 2026-12-18T18:00/);
  assert.doesNotMatch(corrected,/10 AM|8 AM|Should I move/);
  assert.deepEqual(job,before);
});

test("nearby options say a Toronto date once and exclude another day's exact clock",async()=>{
  const {call}=fixture({slots:["2026-12-19T17:00:00.000Z","2026-12-18T14:00:00.000Z",
    "2026-12-18T18:00:00.000Z","2026-12-18T16:00:00.000Z"]});
  const result=await call({action:"options",day:"2026-12-18",local_time:"12:00"});
  assert.match(result,/unavailable.*11 AM.*1 PM/);
  assert.equal(result.match(/December 18/g).length,1);
  assert.doesNotMatch(result,/12 PM|9 AM|December 19/);
});

test("same-day requests for the booked time do not propose another appointment",async()=>{
  const {call}=fixture();
  assert.equal(await call({action:"options",day:"same_day",local_time:"14:00"}),"Already booked for 2 PM. No change.");
});

test("unclear corrected times prompt for just the missing or conflicting detail",async()=>{
  const {call}=fixture();
  const ask=extra=>call({action:"options",day:"same_day",local_time:"15:00",...extra});
  assert.match(await ask({day:"next_week"}),/Clarify which day/);
  assert.match(await ask({local_time:"25:00"}),/Clarify the local time/);
  assert.match(await ask({period:"morning"}),/Clarify AM or PM/);
  assert.match(await ask({direction:"earlier"}),/earlier or later/);
});

test("natural refusals end the proposed change without another readback",async()=>{
  for(const action of ["move","cancel"]){
    const {call,job}=fixture(), before={...job};
    for(const reply of ["No, thank you.","Leave it as is.","Keep it the same!","No, thanks."]){
      const result=await call({action,slot,commit:true},reply);
      assert.match(result,/original appointment is unchanged/);
      assert.doesNotMatch(result,/December|PM|AM|\?/);
    }
    assert.deepEqual(job,before);
  }
});

test("returning tool exposes clock corrections and time checks without repeated intake",()=>{
  const {returningInstructions,returningTool}=load("voice/returning",{},"returningInstructions,returningTool");
  const props=returningTool.function.parameters.properties;
  assert.equal(props.time_only.type,"boolean");
  assert.equal(props.local_time.type,"string");
  assert.match(returningInstructions,/Reuse exact answers/);
  assert.match(returningInstructions,/discard the previous choice/);
});

test("truncated or uncounted calendars cannot advertise appointment capacity",async()=>{
  for(const count of [null,undefined,1,0]){
    const calendar={from(){return this},select(_,opts){assert.equal(opts.count,"exact");return this},
      eq(){return this},in(){return this},gte(){return this},lte(){return {data:[],count}}};
    const {findOpenSlots}=load("scheduling",{...require("date-fns-tz"),...require("date-fns"),
      shopCalendar,supabaseAdmin:()=>calendar},"findOpenSlots");
    const result=findOpenSlots({...shop,business_hours:{thu:["08:00","17:00"]}},60,{now,firstDay:1,days:1});
    if(count===0)assert.equal((await result).length,1);
    else await assert.rejects(result,/Incomplete booking calendar/);
  }
});

function journey(){
  const {jobs,deps}=fixture({empty:true});
  const day=shopCalendar(shop.timezone).days[2].key;
  const tz=require("date-fns-tz");
  const iso=hour=>tz.fromZonedTime(day+"T"+hour+":00:00",shop.timezone).toISOString();
  const original=iso("10"), next=iso("13");
  const company={...shop,business_hours:Object.fromEntries("sun mon tue wed thu fri sat".split(" ").map(d=>[d,["08:00","17:00"]]))};
  const scope={...deps,...tz,createHash:crypto.createHash,validCallerId:s=>s,
    getJobType:()=>({id:"drain",label:"Drain",duration_minutes:60}),
    isSlotFree:async()=>true,findOpenSlots:async()=>[original,next].map(start=>({start,label:start}))};
  const {createJobFromIntake}=load("jobs",scope,"createJobFromIntake");
  const {manageVisit}=load("voice/returning",scope,"manageVisit");
  const {runTool}=load("../app/api/voice/vapi/route",{...scope,createJobFromIntake,manageVisit},"runTool");
  const invoke=(name,args,id,messages=[])=>runTool(company,name,args,{call:{id,customer:{number:caller}},artifact:{messages}});
  const book=id=>invoke("book_job",{customer_name:"Alex Fixture",callback_number:caller,urgency:"routine",slot_start:original},id);
  return {jobs,book,next,invoke,original};
}

test("synthetic voice journey keeps one job from booking code through lookup, move and cancellation",async()=>{
  const {book,jobs,invoke,next}=journey();
  const booked=await book("first");
  assert.match(booked,/^Booked/);
  const code=booked.match(/(?:\d ){7}\d/)[0].replaceAll(" ","");
  const visit=(action,extra={},messages=[])=>invoke("manage_visit",{name:"Alex Fixture",code,action,...extra},"return",messages);
  assert.match(await visit("lookup"),/10 AM/);
  assert.match(await visit("options",{day:"same_day",local_time:"13:00"}),/1 PM/);
  const result=await visit("move",{slot:next});
  const turns=[{role:"tool",result},{role:"assistant",content:result.split('"')[1]},{role:"user",content:"yes"}];
  assert.match(await visit("move",{slot:next,commit:true},turns),/moved to 1 PM/);
  assert.equal(jobs[0].scheduled_start,next);
  const cancel=cancellationTurns(await visit("cancel"));
  assert.match(await visit("cancel",{commit:true},cancel),/cancelled/);
  assert.match(await visit("lookup"),/No upcoming/);
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].queue_alerts,false);
});

test("two distinct calls pass the availability check but only the winning insert confirms",async()=>{
  const {book,jobs}=journey();
  const results=await Promise.all([book("alpha"),book("beta")]);
  assert.equal(results.filter(s=>s.startsWith("Booked")).length,1);
  assert.equal(results.filter(s=>s.includes("just taken")).length,1);
  assert.equal(jobs.length,1);
});

test("an interrupted turn cannot silently reuse an older move or cancellation answer",async()=>{
  for(const action of ["cancel","move"]){
    const {call,job}=fixture(),before={...job};
    const result=await call({action,slot});
    const turns=action==="cancel"?cancellationTurns(result):
      [{role:"tool",result},{role:"bot",message:result.split('"')[1]},{role:"user",message:"yes"}];
    for(const gap of [{role:"user",message:" "},{role:"bot",content:""}]){
      for(const speech of [[...turns,gap],[...turns.slice(0,2),gap,turns[2]]])
        assert.match(await call({action,slot,commit:true},speech),/No change/);
    }
    assert.deepEqual(job,before);
  }
});

test("a changed job priority requires a fresh move confirmation",async()=>{
  const {call,job}=fixture(),args={action:"move",slot};
  const turns=result=>[{role:"tool",result},{role:"bot",message:result.split('"')[1]},{role:"user",message:"yes"}];
  const stale=turns(await call(args));
  job.urgency="urgent";
  assert.match(await call({...args,commit:true},stale),/No change/);
  assert.match(await call({...args,commit:true},turns(await call(args))),/moved/);
});

test("invalid day or period corrections never widen a booking search",async()=>{
  const {ask,searches}=availability();
  for(const day of [42,[],{}, "  "])assert.match(await ask(undefined,day),/Clarify/);
  for(const period of ["evening","am",["morning"]])assert.match(await ask(undefined,"tomorrow",period),/Clarify/);
  assert.equal(searches.length,0);
});

test("malformed rescheduling preferences cannot silently expand an appointment search",async()=>{
  let searches=0;
  const {call,job}=fixture({get slots(){searches++;return []}});
  const before={...job};
  for(const invalid of [{day:" "},{day:false},{period:"evening"},{direction:"earliest"},{direction:["later"]}]){
    assert.match(await call({action:"options",...invalid}),/Clarify.*No change/);
  }
  assert.equal(searches,0);
  assert.deepEqual(job,before);
});
