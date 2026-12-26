const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const docs=path.join(__dirname,"../docs");
const read=name=>fs.readFileSync(path.join(docs,name),"utf8");
test("callback retention is bounded and preserves unmatched callbacks",()=>{
 const sql=read("customer-sms-inbox-retention.draft.sql");
 assert.match(sql,/p_limit\s*<\s*1\s+or\s+p_limit\s*>\s*200/i);
 assert.match(sql,/p_min_age\s*<\s*interval '30 days'/i);
 assert.match(sql,/join public\.customer_texts t on t\.provider_sid=i\.provider_sid/i);
 assert.match(sql,/t\.send_state in \('delivered','failed','cancelled'\)/i);
 assert.match(sql,/i\.last_checked_at is not null/i);
 assert.match(sql,/for update of i skip locked/i);
 assert.doesNotMatch(sql,/security definer/i);
 assert.match(sql,/revoke all on function public\.prune_resolved_customer_sms_callbacks\(integer,interval\) from public,anon,authenticated/i);
});
test("inbox reconciliation rotates scan and never submits messages",()=>{
 const sql=read("customer-sms-inbox-reconcile.draft.sql");
 assert.match(sql,/last_checked_at asc nulls first/i);
 assert.match(sql,/set last_checked_at=clock_timestamp\(\)/i);
 assert.match(sql,/for update of i skip locked/i);
 assert.doesNotMatch(sql,/twilio|send_sms|send_message|http_post/i);
 assert.match(sql,/revoke all on function public\.reconcile_customer_sms_inbox\(integer\) from public,anon,authenticated/i);
});
test("health monitoring is read-only and service-role restricted",()=>{
 const sql=read("customer-sms-inbox-monitor.draft.sql");
 assert.match(sql,/language sql stable security invoker/i);
 assert.match(sql,/not exists \(select 1 from public\.customer_texts/i);
 assert.match(sql,/send_state='unknown'/i);
 assert.match(sql,/revoke all on function public\.customer_sms_reconciliation_health\(\) from public,anon,authenticated/i);
 assert.doesNotMatch(sql,/\b(delete|update|insert)\s+(from|into|public\.)/i);
});
