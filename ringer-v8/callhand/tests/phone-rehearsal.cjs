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
const model=moduleFrom("lib/phone-rehearsal.ts");
const {advance,initial,demo}=model;
const step=(s,type,value)=>advance(s,{type,value});
const ready=step(initial,"start");

test("simulation gates setup and ignores duplicate starts",()=>{
  assert.equal(step(initial,"test"),initial);
  assert.equal(ready.phase,"guide");
  assert.equal(step(ready,"start"),ready);
  assert.equal(step(ready,"test"),ready);
  assert.equal(step(ready,"recover"),ready);
  assert.equal(step(ready,"reset"),initial);
});
test("pending approval creates no early assignment",()=>{
  const waiting=step(step(initial,"scenario","pending"),"start");
  assert.equal(waiting.receipt,undefined);
  assert.equal(step(waiting,"start"),waiting);
  assert.equal(step(waiting,"continue"),waiting);
  assert.deepEqual(step(waiting,"recover"),readyWithScenario("pending"));
});
function readyWithScenario(scenario){return {...ready,scenario};}
test("lost provider replies and Vapi retries reuse the original assignment",()=>{
  for(const scenario of ["lost","offline"]){
    const retry=step(step(initial,"scenario",scenario),"start");
    assert.equal(retry.phase,scenario==="lost"?"reconcile":"offline");
    assert.equal(retry.assistant,undefined);
    assert.equal(step(retry,"start"),retry);
    const connected=step(retry,"recover");
    assert.equal(connected.receipt,retry.receipt);
    assert.deepEqual(connected.assistant,demo);
    assert.equal(step(connected,"recover"),connected);
  }
});
test("unconfirmed and foreign assignments never advance to the greeting",()=>{
  for(const receipt of [undefined,{...ready.receipt,shop:"Other"},{...ready.receipt,line:"+14165550143"}]){
    const s=step({...initial,phase:"reconcile",receipt},"recover");
    assert.equal(s.phase,"reconcile");
    assert.equal(s.assistant,undefined);
    assert.equal(step(s,"test"),s);
  }
  for(const mismatch of [{shop:"Other"},{line:"+14165550143"},{greeting:"Wrong shop"}]){
    const s=step(ready,"continue");
    assert.equal(step({...s,assistant:{...s.assistant,...mismatch}},"test").phase,"failed");
  }
});
test("voicemail cannot pass and routing edits require another test without a new line",()=>{
  const failed=step(step(ready,"continue"),"voicemail");
  assert.equal(failed.phase,"failed");
  assert.equal(step(failed,"test"),failed);
  const done=step(step(failed,"continue"),"test");
  assert.equal(done.phase,"passed");
  const changed=step(step(step(done,"change"),"mode","all"),"start");
  assert.equal(changed.phase,"guide");
  assert.equal(changed.receipt,done.receipt);
});

function screen(state){
  const events=[];
  const Page=moduleFrom("app/dashboard/settings/phone-preview/page.tsx",{
    "react/jsx-runtime":require("react/jsx-runtime"),
    react:{useReducer:()=>[state,event=>events.push(event)]},
    "@/lib/phone-rehearsal":model
  }).default;
  const tree=Page();
  const html=renderToStaticMarkup(tree);
  function click(label){
    function find(node){
      if(Array.isArray(node))return node.map(find).find(Boolean);
      if(!React.isValidElement(node))return;
      if(node.type==="button" && node.props.children===label)return node.props.onClick;
      return find(node.props.children);
    }
    const handler=find(tree);
    assert.ok(handler,label);
    handler();
    return advance(state,events.pop());
  }
  return {html,click};
}
test("rendered controls walk through the rehearsal without a provider or a dial link",()=>{
  let s=initial;
  for(const label of ["Simulate Twilio and Vapi setup","Practise the test call","Simulate voicemail","Retry simulated test","Simulate pickup"]){
    const page=screen(s);
    assert.doesNotMatch(page.html,/tel:|sms:|<form|Simulation complete/);
    s=page.click(label);
  }
  assert.match(screen(s).html,/Simulation complete/);
  assert.match(screen(s).html,/Thanks for calling Maple Leaf Plumbing/);
  assert.equal(screen(s).click("Reset preview"),initial);
});
test("carrier guidance applies only to forwarding modes",()=>{
  for(const carrier of Object.keys(model.carriers)){
    for(const mode of Object.keys(model.modes)){
      const {html}=screen({...ready,mode,carrier});
      if(mode==="direct")assert.doesNotMatch(html,/Rogers|Bell|TELUS|forwarding/);
      else {
        assert.match(html,mode==="all"?/every call immediately/:/busy and unanswered/);
        assert.match(html,({rogers:/Rogers/,bell:/No Answer Transfer/,telus:/TELUS/,other:/original routing/})[carrier]);
      }
    }
  }
});

const chrome=["/usr/bin/google-chrome","/usr/bin/chromium-browser"].find(p=>fs.existsSync(p));
test("phone preview fits six widths through setup, recovery and completion",{skip:!chrome},t=>{
  const dir=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"phone-preview-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const check=step(ready,"continue");
  const states=[initial,step(step(initial,"scenario","uncertain"),"start"),{...ready,carrier:"rogers"},step(step(initial,"scenario","lost"),"start"),check,step(check,"voicemail"),step(check,"test")];
  const fallback=step(step(initial,"scenario","unavailable"),"start");
  states.push(fallback,step(fallback,"switch"),step(step(initial,"scenario","blocked"),"start"));
  const signup=step(initial,"signup"), repaired=step(signup,"repair");
  states.push(signup,repaired,step(step(step(repaired,"register"),"continue"),"test"));
  const views=states.map(s=>screen(s).html).join("")+boardHtml(queue.newBoard());
  const srcdoc=("<!doctype html><style>"+fs.readFileSync("src/app/globals.css","utf8")+"</style><main class='content'>"+views+"</main>").replaceAll("&","&amp;").replaceAll('"',"&quot;");
  const widths=[320,375,390,430,768,1280];
  const file=path.join(dir,"index.html");
  fs.writeFileSync(file,'<!doctype html>'+widths.map(w=>'<iframe width="'+w+'" height="1100" srcdoc="'+srcdoc+'"></iframe>').join("")+
    '<script>window.onload=()=>{document.body.dataset.results=[...document.querySelectorAll("iframe")].map(f=>{const d=f.contentDocument;if(d.querySelectorAll("progress").length!=='+states.length+')return "missing";if(d.querySelectorAll("article.card").length<6)return "dashboard";if([...d.querySelectorAll("button,select")].some(e=>e.getBoundingClientRect().height<44))return "target";return [d.documentElement,...d.querySelectorAll(".card,button")].some(e=>e.scrollWidth>e.clientWidth)?f.width:"ok"}).join(",")}</script>');
  const html=execFileSync(chrome,["--headless","--disable-gpu","--disable-background-networking","--user-data-dir="+path.join(dir,"profile"),"--dump-dom",pathToFileURL(file).href],{encoding:"utf8",timeout:30000,maxBuffer:4000000,stdio:["ignore","pipe","pipe"]});
  assert.equal(html.match(/data-results="([^"]+)"/)?.[1],widths.map(()=>"ok").join(","));
});

for(const provider of ["twilio","telnyx"]){
  test(provider+" can offer an approved alternative only before ordering",()=>{
    const selected=step(initial,"provider",provider);
    const offer=step(step(selected,"scenario","unavailable"),"start");
    assert.equal(offer.phase,"alternate");
    assert.equal(offer.receipt,undefined);
    const other=provider==="twilio"?"telnyx":"twilio";
    const assigned=screen(offer).click("Simulate setup with "+model.providers[other]);
    assert.equal(assigned.receipt.provider,other);
    assert.equal(assigned.assistant.line,other==="twilio"?demo.line:"+14165550143");
    assert.equal(step(assigned,"switch"),assigned);
    const done=step(step(assigned,"continue"),"test");
    assert.equal(done.phase,"passed");
    const changed=step(done,"change");
    assert.equal(step(changed,"provider",provider),changed);
    assert.equal(step(changed,"start").receipt,assigned.receipt);
    assert.equal(step(done,"reset"),initial);
  });
  test(provider+" never switches on approval delays, lost replies or assistant errors",()=>{
    for(const scenario of ["pending","lost","offline","blocked"]){
      const s=step(step(step(initial,"provider",provider),"scenario",scenario),"start");
      assert.equal(step(s,"switch"),s);
      assert.equal(step(s,"provider",model.alternate(provider)),s);
      assert.equal(step(s,"start"),s);
      if(scenario==="blocked"){
        assert.equal(step(s,"recover"),s);
        assert.equal(s.receipt,undefined);
        assert.doesNotMatch(screen(s).html,/Simulate setup with/);
      }else{
        assert.equal(step(s,"recover").receipt.provider,provider);
      }
    }
  });
}
test("another provider's receipt or greeting cannot verify a demo route",()=>{
  const other=step(step(initial,"provider","telnyx"),"start");
  const check=step(ready,"continue");
  for(const key of ["receipt","assistant"]){
    assert.equal(step({...check,[key]:{...check[key],provider:"telnyx"}},"test").phase,"failed");
  }
  const unresolved=step({...initial,phase:"reconcile",receipt:other.receipt},"recover");
  assert.equal(unresolved.phase,"reconcile");
  assert.equal(unresolved.assistant,undefined);
  assert.equal(step(initial,"provider","unknown"),initial);
});

for (const provider of ["twilio","telnyx"]) {
  test(provider+" checks an uncertain order before assigning the original line",()=>{
    const order=step(step(step(initial,"provider",provider),"scenario","uncertain"),"start");
    assert.equal(order.phase,"uncertain");
    assert.match(screen(order).html,/Check the original request/);
    const pending=step(order,"recover");
    assert.equal(pending.phase,"pending");
    assert.equal(pending.requested,order.requested);
    for (const state of [order,pending]) {
      assert.equal(state.receipt,undefined);
      assert.equal(state.assistant,undefined);
      for (const action of ["switch","start","continue","test","provider"])
        assert.equal(step(state,action,model.alternate(provider)),state);
      for (const requested of [undefined,{...order.requested,shop:"Other"},
        {...order.requested,provider:model.alternate(provider)},{...order.requested,line:"+14165550199"}]) {
        const stale={...state,requested};
        assert.equal(step(stale,"recover"),stale);
      }
    }
    const approved=step(pending,"recover");
    assert.equal(approved.phase,"guide");
    assert.deepEqual(approved.receipt,order.requested);
    assert.equal(step(approved,"recover"),approved);
  });
}

test("demo signup requires the sample business and contact before ordering",()=>{
  const missing=screen(initial).click("Practise business signup");
  assert.match(screen(missing).html,/missing demo contact/);
  for(const event of ["start","register","switch","recover","test"])
    assert.equal(step(missing,event),missing);
  const valid=screen(missing).click("Use sample phone number");
  for(const bad of [{name:"Foreign"},{phone:"invalid"},{trade:"other"},{termsRecorded:false}]){
    const state={...valid,profile:{...valid.profile,...bad}};
    assert.equal(step(state,"register"),state);
  }
  const setup=screen(valid).click("Simulate signup and setup");
  assert.equal(setup.phase,"guide");
  assert.equal(step(setup,"register"),setup);
  assert.equal(step(setup,"reset"),initial);
  assert.equal(model.demoActive(step(step(ready,"continue"),"test")),false);
});

for(const provider of ["twilio","telnyx"]){
  test(provider+" signup waits for approval, correct pickup and a new test after edits",()=>{
    let s=step(step(initial,"provider",provider),"scenario","uncertain");
    for(const event of ["signup","repair","register","recover","recover","continue","voicemail"]){
      s=step(s,event);
      assert.equal(model.demoActive(s),false);
    }
    assert.equal(s.phase,"failed");
    const passed=step(step(s,"continue"),"test");
    assert.equal(model.demoActive(passed),true);
    assert.match(screen(passed).html,/Demo receptionist active/);
    for(const key of ["requested","receipt","assistant"])
      assert.equal(model.demoActive({...passed,[key]:{...passed[key],shop:"Other"}}),false);
    const edited=step(step(passed,"change"),"mode","direct");
    assert.equal(model.demoActive(edited),false);
    const next=step(edited,"start");
    assert.equal(next.receipt,passed.receipt);
    assert.equal(model.demoActive(step(step(next,"continue"),"test")),true);
  });
}

test("signup handles blocked inventory and explicit fallback without losing the profile",()=>{
  const register=scenario=>step(step(step(step(initial,"scenario",scenario),"signup"),"repair"),"register");
  const blocked=register("blocked");
  assert.equal(blocked.phase,"blocked");
  assert.equal(blocked.requested,undefined);
  assert.equal(step(blocked,"switch"),blocked);
  const offered=register("unavailable");
  assert.equal(offered.requested,undefined);
  const setup=step(offered,"switch");
  assert.equal(setup.provider,"telnyx");
  assert.equal(setup.profile,offered.profile);
  assert.equal(model.demoActive(step(step(setup,"continue"),"test")),true);
});

const queue=moduleFrom("lib/onboarding-preview.ts",{"./phone-rehearsal":model});
function boardHtml(state){
  const Page=moduleFrom("app/dashboard/settings/phone-preview/onboarding/page.tsx",{
    "react/jsx-runtime":require("react/jsx-runtime"),
    react:{useReducer:()=>[state,()=>{}]},
    "@/lib/phone-rehearsal":model,
    "@/lib/onboarding-preview":queue
  }).default;
  return renderToStaticMarkup(Page());
}
const nextShop=(board,shop)=>queue.updateBoard(board,{type:"next",shop});
const filterBoard=(board,value)=>queue.updateBoard(board,{type:"filter",value});

test("onboarding overview counts each example once and filters without exposing other rows",()=>{
  const b=queue.newBoard();
  const html=boardHtml(b);
  assert.doesNotMatch(html,/tel:|sms:|<form|\+1416/);
  for(const [status,count] of Object.entries({issue:3,pending:1,waiting:1,ready:1})){
    const view=boardHtml(filterBoard(b,status));
    assert.ok(html.includes(queue.labels[status]+" · "+count));
    assert.equal((view.match(/<article/g)||[]).length,count);
    for(const shop of b.shops) assert.equal(view.includes(shop.name),queue.describe(shop.setup).status===status);
  }
});
test("double tap, hidden row and pre-reset actions cannot skip onboarding steps",()=>{
  const b=queue.newBoard(), shop=b.shops.find(x=>x.setup.phase==="uncertain");
  const pending=nextShop(b,shop);
  assert.equal(nextShop(pending,shop),pending);
  const hidden=filterBoard(b,"ready");
  assert.equal(nextShop(hidden,shop),hidden);
  const reset=queue.updateBoard(pending,{type:"reset"});
  assert.equal(nextShop(reset,shop),reset);
  for(const row of b.shops) {
    const updated=pending.shops.find(x=>x.name===row.name);
    if(row!==shop) assert.equal(updated,row);
    else assert.equal(updated.setup.phase,"pending");
  }
});
test("approval clears the filtered queue but pickup is still required",()=>{
  let b=filterBoard(queue.newBoard(),"pending");
  const shop=b.shops.find(x=>x.setup.phase==="pending");
  b=nextShop(b,shop);
  assert.match(boardHtml(b),/No businesses in this view/);
  const updated=b.shops.find(x=>x.name===shop.name);
  assert.equal(queue.describe(updated.setup).status,"waiting");
  assert.equal(nextShop(b,updated),b);
});
test("all six simulations require verified pickup, including voicemail recovery",()=>{
  let b=queue.newBoard();
  for(let i=0;i<b.shops.length;i++){
    for(let attempts=0;attempts<6;attempts++){
      const row=b.shops[i];
      if(queue.describe(row.setup).status==="ready")break;
      b=nextShop(b,row);
    }
    const row=b.shops[i];
    assert.equal(model.demoActive(row.setup),true);
    assert.equal(nextShop(b,row),b);
    assert.equal(queue.describe({...row.setup,receipt:undefined}).status,"issue");
  }
  assert.match(boardHtml(b),/Ready · 6/);
});

const tick=board=>queue.updateBoard(board,{type:"hour"});
const delayed=board=>queue.rankedRows(board).filter(row=>row.stalled);

test("delay flags start exactly at four or 24 hours and exclude verified shops",()=>{
  const start=queue.newBoard();
  for(const shop of start.shops){
    const status=queue.describe(shop.setup).status;
    const limit=status==="issue"?4:24;
    const b={...start,hour:50};
    const sample={...shop,since:51-limit};
    assert.equal(queue.inspectShop(b,sample).stalled,false);
    assert.equal(queue.inspectShop(tick(b),sample).stalled,status!=="ready");
  }
  assert.equal(delayed({...start,hour:1000}).length,5);
});

test("stalled view ranks issues first, then longest waits, without changing the examples",()=>{
  const start=queue.newBoard(), b=tick(start);
  assert.equal(delayed(start).length,2);
  assert.equal(b.shops,start.shops);
  assert.deepEqual(delayed(b).map(r=>r.shop.setup.phase),["failed","guide","pending"]);
  const html=boardHtml(filterBoard(b,"stalled"));
  assert.match(html,/Demo hour 1 · 3 stalled/);
  assert.equal((html.match(/<article/g)||[]).length,3);
  assert.ok(html.indexOf("Cedar Pipeworks")<html.indexOf("Parkside Mechanical"));
  assert.doesNotMatch(html,/Blue Spruce Plumbing|Birch Drain Service/);
  assert.deepEqual(queue.updateBoard(b,{type:"reset"}),start);
});

test("only successful progress restarts the affected timer and removes that stall",()=>{
  const b=filterBoard(tick(queue.newBoard()),"stalled");
  const hidden=b.shops.find(shop=>shop.setup.phase==="signup");
  assert.equal(nextShop(b,hidden),b);
  const pending=delayed(b).find(row=>row.status==="pending").shop;
  const after=nextShop(b,pending);
  const row=queue.rankedRows(after).find(r=>r.shop.name===pending.name);
  assert.equal(row.hours,0);
  assert.equal(row.status,"waiting");
  assert.equal(row.stalled,false);
  assert.equal(nextShop(after,pending),after);
  assert.deepEqual(delayed(after),delayed(b).filter(r=>r.shop!==pending));
  assert.equal(delayed({...after,hour:after.hour+24}).some(r=>r.shop===row.shop),true);
});
