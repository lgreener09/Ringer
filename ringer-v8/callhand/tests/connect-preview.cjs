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
const model=moduleFrom("lib/connect-preview.ts",{"./phone-rehearsal":phones});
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
    assert.equal(route(probe(down,provider,true),s.lines[i]),"Connected");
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
  const states=[active,down,operate(toggle(down,0),{type:"advance"})];
  const views=states.map(s=>screen(s).html).join("");
  const srcdoc=("<!doctype html><style>"+fs.readFileSync("src/app/globals.css","utf8")+"</style><main class='content'>"+views+"</main>").replaceAll("&","&amp;").replaceAll('"',"&quot;");
  const widths=[320,375,390,430,768,1280];
  const file=path.join(dir,"index.html");
  fs.writeFileSync(file,'<!doctype html>'+widths.map(w=>'<iframe width="'+w+'" height="1100" srcdoc="'+srcdoc+'"></iframe>').join("")+
    '<script>window.onload=()=>{document.body.dataset.results=[...document.querySelectorAll("iframe")].map(f=>{const d=f.contentDocument;if(d.querySelectorAll("h1").length!==3)return "missing";if([...d.querySelectorAll("button,select")].some(e=>e.getBoundingClientRect().height<44))return "target";return [d.documentElement,...d.querySelectorAll(".card,button,.spread,.row")].some(e=>e.scrollWidth>e.clientWidth)?f.width:"ok"}).join(",")}</script>');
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
