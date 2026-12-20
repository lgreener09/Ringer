-- Disposable transaction, including all synthetic records.
begin;
do $$
declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); j uuid:=gen_random_uuid(); u uuid:=gen_random_uuid();
begin
 insert into public.companies(id,name,slug) values(a,'Test A',a::text),(b,'Test B',b::text);
 insert into public.jobs(id,company_id,source,urgency,summary) values(j,a,'call','routine','test');
 insert into public.call_watch(company_id,call_ref,attempted,finished,first_seen) values
 (a,a::text,true,true,now()),(a,'late',false,false,now()-interval '21 minutes'),
 (a,'active',false,false,now()),(b,b::text,false,true,now());
 insert into public.calls(company_id,vapi_call_id,duration_seconds,ended_reason) values
 (a,a::text,180,'customer-ended-call'),(b,b::text,20,'customer-ended-call');
 if (select count(*) from public.call_review where company_id in(a,b))<>3 then raise exception 'review filters'; end if;
 begin
   update public.calls set job_id=j where company_id=b;
   raise exception 'wrong shop allowed';
 exception when raise_exception then if sqlerrm <> 'Call shop mismatch' then raise; end if; end;
 update public.calls set job_id=j where company_id=a;
 if (select count(*) from public.call_review where company_id=a)<>1 then raise exception 'late booking link'; end if;
 insert into auth.users(id) values(u);
 insert into public.company_members(company_id,user_id,role) values(a,u,'dispatcher');
 perform set_config('request.jwt.claim.sub',u::text,true);
 set local role authenticated;
 if (select count(*) from public.call_review)<>1 or exists(select from public.calls where company_id=b)
   or has_column_privilege('authenticated','public.call_watch','company_id','update')
   or has_column_privilege('authenticated','public.companies','stripe_customer_id','update')
   or has_table_privilege('anon','public.call_review','select') then raise exception 'tenant isolation'; end if;
 update public.call_watch set reviewed=true where company_id=a and call_ref='late';
 if exists(select from public.call_review) then raise exception 'review action'; end if;
end $$;
rollback;
