// Exercise the production stylesheet with synthetic data, without a login or network.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const chrome = ["/usr/bin/google-chrome","/usr/bin/chromium-browser"].find(p=>fs.existsSync(p));
test("dashboard cards and long names fit at mobile and desktop widths", {skip:!chrome}, async t=>{
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(),"ringer-layout-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const fixture = '<style>'+require('fs').readFileSync('src/app/globals.css')+'</style><div class="main"><header class="topbar"><span class="topbar-title">TorontoPlumbingAndHeatingServicesCompany</span><a class="btn sm">New job</a></header><main class="content"><div class="stack-lg"><div class="alert-box err row"><strong>3 open emergencies</strong><a>Review open jobs</a></div><div class="alert-box info row"><strong>12 calls need review</strong><a>Review calls</a></div><div class="card stack"><form class="spread" style="flex-wrap:wrap;gap:10px"><div style="min-width:0;overflow-wrap:anywhere">Booking attempted without a linked job<br>+1 416 555 0100 · Dec 20, 2026, 11:45 AM</div><button class="btn secondary">Mark reviewed</button></form></div><div class="stats">'+['Calls answered today','New jobs today','Open emergencies','Minutes this month'].map((v,i)=>'<div class="stat"><div class="stat-label">'+v+'</div><div class="stat-value">'+(i==3?'1500 / 2000':'123')+'</div></div>').join('')+'</div><div class="grid-3"><div><div class="card-head"><h2>Today’s schedule</h2><a>See all (12)</a></div><div class="item"><span>11 AM</span><span>customernamewithalongemailaddress@example.com</span><span>Routine</span></div></div></div></div></main></div>';
  // Render the actual recovery screen alongside the synthetic dashboard.
  const ts = require("typescript");
  const page = {};
  const js = ts.transpileModule(fs.readFileSync("src/app/onboarding/page.tsx","utf8"), {
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}
  }).outputText;
  Function("require","exports",js)(key=>key==="react/jsx-runtime" || key==="node:crypto" ? require(key) :
    key==="@/lib/trade-packs" ? {listTradePacks:()=>[{id:"plumbing",label:"Plumbing"}]} : {},page);
  const recovery = require("react-dom/server").renderToStaticMarkup(
    await page.default({searchParams:Promise.resolve({error:"setup-unconfirmed"})})
  );
  const setup = require("react-dom/server").renderToStaticMarkup(
    await page.default({searchParams:Promise.resolve({error:"Enter a valid 10-digit mobile number"})})
  );
  const settings={};
  const settingsJs=ts.transpileModule(fs.readFileSync("src/app/dashboard/settings/page.tsx","utf8"),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}
  }).outputText;
  const deps={
    "react/jsx-runtime":require("react/jsx-runtime"),"next/link":{default:"a"},
    "../ui":{Notice:()=>null,PageHead:()=>null},"@/lib/notify":{smsConfigured:()=>false},
    "@/lib/dashboard/data":{getCtx:()=>({company:{name:"Fixture",timezone:"America/Toronto"}})},
    "@/lib/email":{inboundAddress:()=>"fixture@example.invalid"},
    "@/lib/trade-packs":{getTradePack:()=>({label:"Plumbing"})},
    "@/lib/plans":{getPlan:()=>({features:{customerTexts:true}})}
  };
  Function("require","exports",settingsJs)(key=>deps[key]??{},settings);
  const settingsHtml=require("react-dom/server").renderToStaticMarkup(
    await settings.default({searchParams:Promise.resolve({})}));
  const hours=settingsHtml.match(/<section id="hours"[\s\S]*?<\/section>/)?.[0];
  assert.ok(hours);
  const calls={};
  const callsJs=ts.transpileModule(fs.readFileSync("src/app/dashboard/calls/page.tsx","utf8"),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}
  }).outputText;
  const callDeps={...deps,"../ui":{PageHead:()=>null,Tabs:()=>null},
    "../call-review":{CallReview:()=>null},
    "@/lib/dashboard/data":{...deps["@/lib/dashboard/data"],listCalls:async()=>{throw Error("offline")}}};
  Function("require","exports",callsJs)(key=>callDeps[key]??{},calls);
  const callError=require("react-dom/server").renderToStaticMarkup(
    await calls.default({searchParams:Promise.resolve({tab:"messages"})}));
  const warning = '<div class="banner warn" role="alert">Callback and inbox counts are unavailable. <a href="/dashboard">Reload overview</a></div>';
  const srcdoc = ("<!doctype html>"+fixture+callError+warning+recovery+setup+'<main class="content"><div class="card">'+hours+'</div></main>').replaceAll("&","&amp;").replaceAll('"',"&quot;");
  const widths=[320,375,390,430,768,1280];
  const frames=widths.map(width=>'<iframe width="'+width+'" height="1250" srcdoc="'+srcdoc+'" ></iframe>').join("");
  const file=path.join(dir,"index.html");
  fs.writeFileSync(file, '<!doctype html>'+frames+`
    <script>
    window.onload=()=>{
      const results=[...document.querySelectorAll("iframe")].map(frame=>{
        const doc=frame.contentDocument;
        if (!doc?.querySelector(".stats")) return "missing";
        const history=doc.querySelector('a[href="/dashboard/calls?tab=messages"]');
        if(!history || history.getBoundingClientRect().height<44) return "call retry";
        const retry = doc.querySelector('section[role="alert"] a[href="/dashboard"]');
        if (!retry || retry.getBoundingClientRect().height < 44) return "retry target";
        const submit=doc.querySelector('form.card button[type="submit"]');
        const message=doc.querySelector('form.card [role="alert"]');
        if (!submit || submit.getBoundingClientRect().height<44 || !message?.textContent.includes("10-digit")) return "setup";
        const fields=[...doc.querySelectorAll('form.card #name, form.card #trade, form.card #phone')];
        if(fields.length!==3 || fields.some(el=>el.getBoundingClientRect().height<44 || parseFloat(el.ownerDocument.defaultView.getComputedStyle(el).fontSize)<16))return "setup fields";
        const clocks=[...doc.querySelectorAll('.hours-row input[type="time"]')];
        if(clocks.length!==14 || clocks.some(el=>el.getBoundingClientRect().height<44))return "hours";
        const overflow=[doc.documentElement,...doc.querySelectorAll(".item,.stat,.topbar,.card-head,.alert-box,.spread,.banner,.wrap,.card,.card .btn,.hours-row")].some(el=>el.scrollWidth>el.clientWidth);
        return overflow ? frame.width : "ok";
      });
      document.body.dataset.results=results.join(",");
    }
    </script>`);
  const dom=execFileSync(chrome,["--headless","--disable-gpu","--disable-background-networking",
    "--user-data-dir="+path.join(dir,"profile"),"--dump-dom",
    require("node:url").pathToFileURL(file).href],{encoding:"utf8",timeout:30000,stdio:["ignore","pipe","pipe"]});
  assert.equal(dom.match(/data-results="([^"]+)"/)?.[1],widths.map(()=>"ok").join(","));
});
