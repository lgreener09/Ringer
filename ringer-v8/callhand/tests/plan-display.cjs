const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const ts=require("typescript");
const {renderToStaticMarkup}=require("react-dom/server");

function renderModule(file, deps={}) {
  const js=ts.transpileModule(fs.readFileSync("src/"+file,"utf8"),{compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out={};
  Function("require","exports","process",js)(key=>{
    if(key==="react/jsx-runtime")return require(key);
    if(key.endsWith(".css"))return {};
    assert.ok(Object.hasOwn(deps,key),key);
    return deps[key];
  },out,{env:{}});
  return out;
}
const plans=renderModule("lib/plans.ts");
const empty=()=>null;
const deps={
  "@/lib/plans":plans,"@/lib/env":{APP_NAME:"RINGER"},"next/link":{default:"a"},
  "@/components/SiteChrome":{SiteHeader:empty,SiteFooter:empty},"./PilotForm":{default:empty}
};
test("public plan cards and comparison show the same CAD prices, extra minutes and SMS conditions",()=>{
  for(const file of ["app/page.tsx","app/features/page.tsx"]){
    const html=renderToStaticMarkup(renderModule(file,deps).default());
    for(const price of ["$79","$249","$499","$0.55/min","$0.45/min"])assert.ok(html.includes(price),file+" "+price);
    assert.match(html,/SMS activation/);
    assert.doesNotMatch(html,/Set up in 15 minutes|in about five minutes|texted to you instantly/i);
  }
});
test("pilot dashboard uses the revised prices and keeps checkout hidden when unconfigured",async()=>{
  const page=renderModule("app/dashboard/billing/page.tsx",{
    ...deps,"@/lib/billing/access":renderModule("lib/billing/access.ts"),
    "@/lib/notify":{smsConfigured:()=>false},"date-fns":{format:()=>"Demo date"},"../ui":{PageHead:empty},
    "@/lib/dashboard/data":{
      getCtx:async()=>({company:{id:"demo-shop",plan:"pro",subscription_status:"pilot"},role:"owner"}),
      getUsage:async()=>({used:25,included:500,percent:5,overage:0})
    }
  }).default;
  const html=renderToStaticMarkup(await page({searchParams:Promise.resolve({})}));
  for(const text of ["$79","$249","$499","25 of 500","Online checkout is not available yet"])assert.ok(html.includes(text),text);
  assert.doesNotMatch(html,/api\/billing\/(checkout|portal)/);
});

test("terms and privacy drafts identify the operator and publish one consistent retention rule",()=>{
  const legal=renderModule("lib/legal.ts");
  const terms=renderModule("lib/terms.ts");
  assert.match(terms.TERMS_VERSION,/draft$/);
  for(const page of ["privacy","terms"]){
    const view=renderModule("app/"+page+"/page.tsx",{...deps,"@/lib/legal":legal,"@/lib/terms":terms});
    const html=renderToStaticMarkup(view.default());
    assert.ok(html.includes(legal.RETENTION));
    assert.match(html,/within 30 days after service ends/);
    assert.match(html,/Liam Greenhill, sole proprietor operating as RINGER/);
    assert.match(html,/mailto:liam@getringer.ca/);
    assert.match(html,/Draft for review/);
    assert.doesNotMatch(html,/\[[^\]]+\]|24 months|Ringer Inc\./);
    if(page==="privacy")assert.match(html,/Ohio/);
    else assert.match(html,/href="\/privacy#providers"/);
  }
});
