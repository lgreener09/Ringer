const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const ts=require("typescript");
const React=require("react");
const {renderToStaticMarkup}=require("react-dom/server");
const {execFileSync}=require("node:child_process");
const path=require("node:path");
const {pathToFileURL}=require("node:url");

function moduleFrom(file, deps={}) {
  const js=ts.transpileModule(fs.readFileSync("src/"+file,"utf8"),{compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out={};
  Function("require","exports",js)(key=>{
    assert.ok(Object.hasOwn(deps,key),"Unexpected dependency "+key);
    return deps[key];
  },out);
  return out;
}
const phones=moduleFrom("lib/phone-rehearsal.ts");
const checks=moduleFrom("lib/carrier-check.ts");
const model=moduleFrom("lib/connect-preview.ts",{"./phone-rehearsal":phones,"./carrier-check":checks});
const {newDesk,operate,route,totals,directory,history,health}=model;
const attempt=(s,i,id="a",seconds=150)=>operate(s,{type:"attempt",event:{
  id,seconds,provider:s.lines[i].provider,number:s.lines[i].number
}});
const probe=(s,provider,up)=>operate(s,{type:"probe",provider,up});
const toggle=(s,i)=>operate(s,{type:"toggle",number:s.lines[i].number});

test("a provider outage never routes a call to another line",()=>{
  for(const i of [0,1]){
    const s=newDesk(),provider=s.lines[i].provider;
    const down=probe(s,provider,false);
    assert.equal(route(down,s.lines[i]),"Provider unavailable");
    const blocked=attempt(down,i);
    assert.equal(history(blocked)[0].outcome,"Provider unavailable");
    assert.equal(totals(blocked).usage,0);
    assert.equal(route(down,s.lines[1-i]),"Connected");
    const first=probe(down,provider,true);
    assert.equal(route(first,s.lines[i]),"Recovery pending");
    assert.equal(route(probe(operate(first,{type:"minute"}),provider,true),s.lines[i]),"Connected");
    assert.deepEqual(blocked.lines,s.lines);
  }
});
test("missing, expired and future probes require a new check for the specific provider",()=>{
  const s=newDesk(),old=operate(s,{type:"advance"});
  for(const p of [undefined,{minute:1,up:true},{minute:NaN,up:true},{minute:0,up:"yes"}]){
    assert.equal(health({...s,probes:{twilio:p}},"twilio"),"Unknown");
  }
  assert.equal(route(old,s.lines[0]),"Check required");
  const fresh=probe(old,"twilio",true);
  assert.equal(route(fresh,s.lines[0]),"Connected");
  assert.equal(route(fresh,s.lines[1]),"Check required");
});
test("provider mismatch, foreign assistant and ambiguous numbers cannot route or add costs",()=>{
  const s=newDesk(),line=s.lines[0];
  assert.equal(route(s,{...line,provider:"telnyx"}),"Unverified route");
  for(const lines of [[line,line],[{...line,shop:"other"}],[{...line,assistant:"another shop"}]]){
    const bad={...s,lines};
    assert.equal(route(bad,line),"Unverified route");
    assert.equal(attempt(bad,0),bad);
  }
  const foreign={...attempt(s,0),shop:"other"};
  assert.deepEqual(directory(foreign),[]);
  assert.deepEqual(history(foreign),[]);
  assert.equal(totals(foreign).total,0);
  assert.deepEqual(toggle(foreign,0).lines,foreign.lines);
});
test("usage rounds each call once and scopes repeated event IDs to the provider",()=>{
  const s=newDesk();
  assert.deepEqual(totals(s),{fixed:450,minutes:0,usage:0,total:450});
  for(const seconds of [0,-1,1.2,NaN,Infinity,3601])assert.equal(attempt(s,0,"bad",seconds),s);
  const first=attempt(s,0,"same",61);
  assert.equal(attempt(first,0,"same",100),first);
  const both=attempt(first,1,"same",60);
  assert.deepEqual(totals(both),{fixed:450,minutes:3,usage:8,total:458});
  const paused=attempt(toggle(both,0),0,"pause");
  assert.equal(history(paused)[0].outcome,"Paused");
  assert.deepEqual(totals(paused),totals(both));
  assert.equal(route(toggle(paused,0),s.lines[0]),"Connected");
  assert.deepEqual(operate(paused,{type:"reset"}),s);
});

function screen(state){
  const events=[];
  const Page=moduleFrom("app/dashboard/settings/phone-preview/operations/page.tsx",{
    "react/jsx-runtime":require("react/jsx-runtime"),
    react:{useReducer:()=>[state,event=>events.push(event)]},
    "@/lib/phone-rehearsal":phones,"@/lib/connect-preview":model
  }).default;
  const tree=Page();
  const buttons=[];
  function walk(node){
    if(Array.isArray(node))return node.forEach(walk);
    if(!React.isValidElement(node))return;
    if(node.type==="button")buttons.push(node.props);
    walk(node.props.children);
  }
  walk(tree);
  return {html:renderToStaticMarkup(tree),click(label,index=0){
    buttons.filter(b=>b.children===label)[index].onClick();
    return operate(state,events.pop());
  }};
}
test("preview buttons isolate both providers and show sample costs without a real call",()=>{
  let s=newDesk();
  for(const [label,i] of [["Simulate outage",0],["Test 2 min 30 sec",0],["Test 2 min 30 sec",1]]){
    s=screen(s).click(label,i);
  }
  const {html}=screen(s);
  assert.match(html,/Twilio · Provider unavailable/);
  assert.match(html,/Telnyx · Connected/);
  assert.match(html,/\$4\.56 CAD/);
  assert.doesNotMatch(html,/tel:|sms:|<form/);
  s=screen(s).click("Advance 5 minutes");
  assert.match(screen(s).html,/Check required/);
  assert.deepEqual(screen(s).click("Reset simulation"),newDesk());
});
const chrome=["/usr/bin/google-chrome","/usr/bin/chromium-browser"].find(p=>fs.existsSync(p));
test("connect operations fit six widths with active, failed and stale routes",{skip:!chrome},t=>{
  const dir=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"phone-preview-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const active=attempt(newDesk(),0);
  const down=attempt(probe(active,"telnyx",false),1,"blocked");
  const held=operate(down,{type:"verify",number:down.lines[1].number,scenario:"delay"});
  const states=[active,held,probe(down,"telnyx",true),operate(toggle(down,0),{type:"advance"})];
  const views=states.map(s=>screen(s).html).join("");
  const srcdoc=("<!doctype html><style>"+fs.readFileSync("src/app/globals.css","utf8")+"</style><main class='content'>"+views+"</main>").replaceAll("&","&amp;").replaceAll('"',"&quot;");
  const widths=[320,375,390,430,768,1280];
  const file=path.join(dir,"index.html");
  fs.writeFileSync(file,'<!doctype html>'+widths.map(w=>'<iframe width="'+w+'" height="1100" srcdoc="'+srcdoc+'"></iframe>').join("")+
    '<script>window.onload=()=>{document.body.dataset.results=[...document.querySelectorAll("iframe")].map(f=>{const d=f.contentDocument;if(d.querySelectorAll("h1").length!==4)return "missing";if([...d.querySelectorAll("button,select")].some(e=>e.getBoundingClientRect().height<44))return "target";return [d.documentElement,...d.querySelectorAll(".card,button,.spread,.row")].some(e=>e.scrollWidth>e.clientWidth)?f.width:"ok"}).join(",")}</script>');
  const html=execFileSync(chrome,["--headless","--disable-gpu","--disable-background-networking","--user-data-dir="+path.join(dir,"profile"),"--dump-dom",pathToFileURL(file).href],{encoding:"utf8",timeout:30000,maxBuffer:4000000,stdio:["ignore","pipe","pipe"]});
  assert.equal(html.match(/data-results="([^"]+)"/)?.[1],widths.map(()=>"ok").join(","));
});

test("a healthy provider cannot override a pending, missing or mismatched assignment",()=>{
  for(const [index,label,reason] of [[0,"Simulate timeout","Lookup unavailable"],[1,"Simulate pending order","Pending"]]){
    let s=screen(newDesk()).click(label);
    assert.equal(s.lines[index].assignment,reason);
    assert.equal(route(s,s.lines[index]),"Verify assignment");
    assert.equal(route(s,s.lines[1-index]),"Connected");
    assert.equal(totals(attempt(s,index)).usage,0);
    s=screen(s).click("Simulate wrong number",index);
    assert.equal(s.lines[index].assignment,"Review required");
    s=screen(s).click("Simulate healthy check",index);
    assert.equal(route(s,s.lines[index]),"Verify assignment");
    s=screen(toggle(s,index)).click("Simulate verified match",index);
    assert.equal(route(s,s.lines[index]),"Paused");
    assert.equal(route(toggle(s,index),s.lines[index]),"Connected");
  }
});

const twilio={provider:"twilio",shop:"fixture",number:"+14165550142",
  account:"AC"+"a".repeat(32),sid:"PN"+"b".repeat(32)};
const line={account_sid:twilio.account,sid:twilio.sid,phone_number:twilio.number,status:"in-use",capabilities:{voice:true}};
const telnyx={provider:"telnyx",shop:"fixture",number:"+14165550143",
  order:"00000000-0000-4000-8000-000000000001",connection:"123",reference:"demo"};
const item={phone_number:telnyx.number,status:"success",requirements_met:true};
const order={record_type:"number_order",id:telnyx.order,connection_id:"123",customer_reference:"demo",
  status:"success",requirements_met:true,phone_numbers_count:1,phone_numbers:[item]};

test("Twilio requires exact account, identifier, voice capability and assigned number",()=>{
  assert.equal(checks.assess(twilio,line),"Matched");
  for(const change of [{account_sid:"other"},{sid:"other"},{phone_number:telnyx.number},
    {capabilities:{voice:false}},{capabilities:{voice:"true"}},{status:"released"}]){
    assert.equal(checks.assess(twilio,{...line,...change}),"Review required");
  }
});
test("Telnyx checks the complete single-number order and its individual line",()=>{
  const check=patch=>checks.assess(telnyx,{data:{...order,...patch}});
  assert.equal(check({}),"Matched");
  assert.equal(check({status:"pending"}),"Pending");
  for(const patch of [{id:"other"},{connection_id:"456"},{customer_reference:"other"},
    {phone_numbers_count:2},{phone_numbers:[item,item]},{status:"failure"},{requirements_met:false},
    ...[{status:"failed"},{requirements_met:false},{phone_number:twilio.number}].map(p=>({phone_numbers:[{...item,...p}]}))]){
    assert.equal(check(patch),"Review required");
  }
});
test("concurrent lookups coalesce for one binding only and failed reads can be retried",async()=>{
  const calls=[];
  const check=checks.makeChecker({
    isCurrent:ref=>ref.shop==="fixture" || ref.shop==="other" && ref.sid==="PN"+"c".repeat(32),
    async readNumber(shop,account,sid){
      calls.push([shop,account,sid]);
      if(calls.length===1)throw Error("private error");
      return {...line,sid};
    },
    async readOrder(shop,id){calls.push([shop,id]);return {data:order}}
  });
  const first=check(twilio);
  assert.equal(check({...twilio}),first);
  assert.equal(await first,"Lookup unavailable");
  assert.deepEqual(await Promise.all([check(twilio),check({...twilio,shop:"other",sid:"PN"+"c".repeat(32)}),check(telnyx)]),
    ["Matched","Matched","Matched"]);
  assert.equal(calls.length,4);
  assert.deepEqual(calls.at(-1),["fixture",telnyx.order]);
  assert.equal(await check({...twilio,shop:"other"}),"Review required");
  assert.equal(await check({...twilio,sid:""}),"Review required");
  assert.equal(calls.length,4);
});
test("timeout aborts the original read and a late reply cannot overwrite the retry",async()=>{
  const delayed=Promise.withResolvers();
  let signal;
  const check=checks.makeChecker({isCurrent:()=>true,readNumber(shop,account,sid,abort){
    if(signal)return Promise.resolve({...line,phone_number:telnyx.number});
    signal=abort;
    return delayed.promise;
  }},10);
  const first=check(twilio);
  assert.equal(await first,"Lookup unavailable");
  assert.ok(signal.aborted);
  const retry=check(twilio);
  delayed.resolve(line);
  assert.equal(await retry,"Review required");
  assert.equal(await first,"Lookup unavailable");
});

test("a reassigned line cannot be confirmed by an earlier in-flight lookup",async()=>{
  let current=true;
  const delayed=Promise.withResolvers();
  const started=Promise.withResolvers();
  const check=checks.makeChecker({isCurrent:()=>current,readOrder(){
    started.resolve();
    return delayed.promise;
  }});
  const pending=check(telnyx);
  await started.promise;
  current=false;
  delayed.resolve({data:order});
  assert.equal(await pending,"Review required");
});

test("recovery rejects duplicate and expired checks, accepts gaps of one to four minutes",()=>{
  for(const i of [0,1]){
    const s=newDesk(), line=s.lines[i], p=line.provider;
    const first=probe(probe(s,p,false),p,true);
    for(const gap of [0,1,4,5,10]){
      const next=probe({...first,minute:gap},p,true);
      const confirmed=gap>=1 && gap<5;
      assert.equal(health(next,p),confirmed?"Healthy":"Recovering");
      assert.equal(route(next,line),confirmed?"Connected":"Recovery pending");
      if(!confirmed){
        const held=attempt(next,i);
        assert.equal(totals(held).usage,0);
        assert.equal(history(held)[0].outcome,"Recovery pending");
      }
    }
  }
});

test("a fresh failure resets the streak without resetting outage age or other providers",()=>{
  let s=probe(probe(newDesk(),"twilio",false),"telnyx",false);
  s=probe(probe(s,"twilio",true),"telnyx",true);
  s=operate(s,{type:"minute"});
  s=probe(probe(s,"twilio",false),"telnyx",true);
  assert.equal(s.outages.twilio.since,0);
  assert.equal(route(s,s.lines[1]),"Connected");
  s=probe(s,"twilio",true);
  assert.equal(health(s,"twilio"),"Recovering");
  s=operate(s,{type:"advance"});
  assert.equal(health(s,"twilio"),"Unknown");
  assert.equal(health(probe(s,"twilio",true),"twilio"),"Recovering");
});

test("recovery cannot unpause a line, repair a wrong assignment or replay held attempts",()=>{
  let s=probe(newDesk(),"twilio",false);
  s=attempt(probe(s,"twilio",true),0,"held");
  s=operate(toggle(s,0),{type:"verify",number:s.lines[0].number,scenario:"mismatch"});
  s=probe(operate(s,{type:"minute"}),"twilio",true);
  assert.equal(health(s,"twilio"),"Healthy");
  assert.equal(route(s,s.lines[0]),"Paused");
  s=toggle(s,0);
  assert.equal(route(s,s.lines[0]),"Verify assignment");
  s=operate(s,{type:"verify",number:s.lines[0].number,scenario:"match"});
  assert.equal(route(s,s.lines[0]),"Connected");
  assert.equal(attempt(s,0,"held"),s);
  assert.equal(totals(s).usage,0);
});

test("line controls explain the second check and clear only the recovered outage",()=>{
  let s=screen(newDesk()).click("Simulate outage");
  s=screen(s).click("Simulate healthy check");
  assert.match(screen(s).html,/First check passed/);
  s=screen(s).click("Advance 1 minute");
  assert.match(screen(s).html,/Outage open for 1 min/);
  s=screen(s).click("Simulate healthy check");
  assert.doesNotMatch(screen(s).html,/Outage open/);
  assert.equal(route(s,s.lines[0]),"Connected");
});
