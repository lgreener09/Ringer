const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { stripTypeScriptTypes } = require("node:module");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const redirect = url => { throw new Error(url); };
function component(path, deps = {}) {
  const source = fs.readFileSync("src/app/" + path + ".tsx","utf8");
  const js = ts.transpileModule(source, {compilerOptions:{
    target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out = {};
  Function("require","exports",js)(key => key==="react/jsx-runtime" ? require(key) : deps[key] ?? {},out);
  return out.default;
}
const server = fs.readFileSync("src/lib/supabase/server.ts","utf8");
function access(member, shop) {
  const db = {
    auth:{getUser:async()=>({data:{user:{id:"user"}}})},
    from(table) {
      const query = {select(){return this},eq(){return this},order(){return this},limit(){return this},
        async maybeSingle(){assert.equal(table,"company_members");if(member instanceof Error) throw member;return member},
        async single(){assert.equal(table,"companies");if(shop instanceof Error) throw shop;return shop}};
      return query;
    }
  };
  const src = stripTypeScriptTypes(server.slice(server.indexOf("export async function requireCompany"))).replace("export ","");
  return Function("supabaseServer","redirect",src+"\nreturn requireCompany")(async()=>db,redirect)();
}
const member = {data:{company_id:"shop",role:"owner"}};
test("only a confirmed empty membership starts setup",async()=>{
  await assert.rejects(access({data:null,error:null}), /\/onboarding$/);
  for(const result of [{error:{message:"private"},data:null},new Error("offline"),{}, {data:{}}]) {
    await assert.rejects(access(result), /shop-unavailable/);
  }
  assert.equal((await access(member,{data:{id:"shop"}})).company.id,"shop");
});
test("shop outages and mismatched responses never start another setup",async()=>{
  for(const result of [{error:true},{data:null},{data:{id:"different"}},new Error("offline")]) {
    await assert.rejects(access(member,result), /shop-unavailable/);
  }
});

test("ambiguous setup checks the exact submitted slug without repeating the write",async()=>{
  const src = fs.readFileSync("src/app/onboarding/page.tsx","utf8").split("export default async function")[0];
  const form = new FormData();
  for(const [k,v] of Object.entries({name:"Fixture Shop",phone:"+14165550123",terms:"on",request:"b".repeat(32)})) form.set(k,v);
  for(const recovered of ["shop",null,"   ",42]) {
    let writes=0, slug;
    const db = {async rpc(){writes++;throw Error("connection lost")},from(){return this},select(){return this},
      eq(key,value){slug=[key,value];return this},async maybeSingle(){return {data:recovered?{id:recovered}:null}}};
    const create = Function("listTradePacks","phoneKey","redirect","supabaseServer","TERMS_VERSION",
      stripTypeScriptTypes(src).replace(/^import .*$/gm,"")+"\nreturn createCompany")(
      ()=>[{id:"plumbing"}],phone=>phone,redirect,async()=>db,"v1");
    await assert.rejects(create(form),recovered==="shop"?/welcome=1/:/setup-unconfirmed/);
    assert.equal(writes,1);
    assert.deepEqual(slug,["slug","fixture-shop-"+"b".repeat(16)]);
  }
});

test("recovery pages expose a dashboard check without a create button",async()=>{
  const Page=component("onboarding/page");
  for(const error of ["setup-unconfirmed","shop-unavailable"]) {
    const html=renderToStaticMarkup(await Page({searchParams:Promise.resolve({error})}));
    assert.match(html,/role="alert"/);
    assert.match(html,/href="\/dashboard"/);
    assert.doesNotMatch(html,/<form|Create my front desk/);
  }
});

test("navigation preserves healthy counts and page content during partial outages",async()=>{
  const placeholder=()=>null;
  for (const mask of [0,1,2,3]) {
    let counts;
    const Layout=component("dashboard/layout",{
      "@/lib/dashboard/data":{
        getCtx:async()=>({company:{name:"Shop",terms_version:"v1"}}),
        listJobs:async()=>{if(mask&1)throw Error("private");return [{status:"new"}]},
        listThreads:async()=>{if(mask&2)throw Error("private");return [{},{}]}
      },
      "@/lib/terms":{TERMS_VERSION:"v1"}, "@/lib/plans":{getPlan:()=>({name:"Fixture"}),isServiceActive:()=>true},
      "next/link":{default:placeholder},"./Nav":{default:props=>{counts=props;return null}},
      "@/components/Logo":{Logo:placeholder},"./ui":{Icon:placeholder}
    });
    const html=renderToStaticMarkup(await Layout({children:React.createElement("p",null,"Page available")}));
    assert.equal(counts.callbacks,mask&1?0:1);
    assert.equal(counts.emails,mask&2?0:2);
    assert.equal(html.includes("Reload overview"),!!mask);
    assert.match(html,/Page available/);
    assert.doesNotMatch(html,/private/);
  }
});

test("onboarding keeps validation visible before fields and never echoes an arbitrary URL message",async()=>{
  const Page=component("onboarding/page",{
    "node:crypto":require("node:crypto"),"@/lib/trade-packs":{listTradePacks:()=>[]}
  });
  for(const error of ["Enter a valid 10-digit mobile number","untrusted".repeat(200)]){
    const html=renderToStaticMarkup(await Page({searchParams:Promise.resolve({error})}));
    assert.ok(html.indexOf('role="alert"')>=0 && html.indexOf('role="alert"')<html.indexOf('id="name"'));
    assert.match(html,error.startsWith("Enter")?/10-digit/:/Check your setup details/);
    assert.doesNotMatch(html,/untrusted/);
  }
});

test("a failed setup client opens recovery without exposing the provider error",async()=>{
  const src=fs.readFileSync("src/app/onboarding/page.tsx","utf8").split("export default async function")[0];
  const form=new FormData();
  for(const [key,value] of Object.entries({name:"Fixture",request:"a".repeat(32),phone:"+14165550123",terms:"on"})) form.set(key,value);
  const create=Function("listTradePacks","phoneKey","redirect","supabaseServer",
    stripTypeScriptTypes(src).replace(/^import .*$/gm,"")+"\nreturn createCompany")(
    ()=>[{id:"plumbing"}],phone=>phone,redirect,async()=>{throw Error("private")});
  await assert.rejects(create(form),e=>e.message==="/onboarding?error=shop-unavailable");
});
