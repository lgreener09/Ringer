begin;
-- Rehearse proposed owner-only policy in a disposable transaction; nothing persists.
alter policy "members update company" on public.companies
 using (exists (select 1 from public.company_members m where m.company_id=companies.id and m.user_id=auth.uid() and m.role='owner'))
 with check (exists (select 1 from public.company_members m where m.company_id=companies.id and m.user_id=auth.uid() and m.role='owner'));
create or replace function public.accept_terms(p_company uuid,p_terms_version text)
returns void language plpgsql security definer set search_path to pg_catalog, public, pg_temp as $
begin
 if auth.uid() is null or not exists(select 1 from public.company_members m where m.company_id=p_company and m.user_id=auth.uid() and m.role='owner') then raise exception 'not an owner'; end if;
 if nullif(btrim(p_terms_version),'') is null then raise exception 'terms must be accepted'; end if;
 update public.companies set terms_version=p_terms_version,terms_accepted_at=now(),terms_accepted_by=auth.uid() where id=p_company;
end $;
do $$
declare u uuid:=gen_random_uuid(); other_user uuid:=gen_random_uuid(); staff uuid:=gen_random_uuid(); c uuid; other_shop uuid; booking uuid:=gen_random_uuid(); f text;
begin
 foreach f in array array['public.create_company(text,text,text,text,text)','public.accept_terms(uuid,text)','public.is_member(uuid)']
 loop
   if has_function_privilege('anon',f,'execute') or not has_function_privilege('authenticated',f,'execute') then
     raise exception 'Unexpected grants on %',f;
   end if;
 end loop;
 insert into auth.users(id) values(u),(other_user),(staff);
 perform set_config('request.jwt.claim.sub',u::text,true);
 set local role authenticated;
 c:=public.create_company('Synthetic shop',u::text,'plumbing','+14165550123','fixture-v1');
 if not public.is_member(c) or public.is_member(gen_random_uuid()) then raise exception 'Membership scope'; end if;
 update public.companies set name='Owner edit' where id=c;
 if not found then raise exception 'Owner cannot edit settings'; end if;
 perform public.accept_terms(c,'fixture-v2');
 if not exists(select from public.companies where id=c and terms_version='fixture-v2' and terms_accepted_by=u)
 then raise exception 'Missing terms record'; end if;

 -- Simulate a booking created by the backend after onboarding.
 reset role;
 insert into public.company_members(company_id,user_id,role) values(c,staff,'dispatcher');
 insert into public.jobs(id,company_id,source,urgency,summary,status,scheduled_start,scheduled_end)
 values(booking,c,'call','routine','Fixture visit','scheduled',now()+interval '1 day',now()+interval '25 hours');
 set local role authenticated;
 if not exists(select from public.jobs where id=booking and company_id=c and status='scheduled')
 then raise exception 'Booking missing from own dashboard'; end if;

 perform set_config('request.jwt.claim.sub',staff::text,true);
 if not public.is_member(c) or not exists(select from public.jobs where id=booking) then raise exception 'Staff lost operational read'; end if;
 update public.jobs set summary='Fixture visit' where id=booking;
 if not found then raise exception 'Staff lost operational write'; end if;
 update public.companies set name='Unauthorized edit' where id=c;
 if found then raise exception 'Staff changed owner settings'; end if;
 begin
 perform public.accept_terms(c,'unauthorized'); raise exception 'Staff accepted terms';
 exception when raise_exception then if sqlerrm <> 'not an owner' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',other_user::text,true);
 other_shop:=public.create_company('Second shop',other_user::text,'plumbing','+14165550124','fixture-v1');
 if not public.is_member(other_shop) or public.is_member(c)
    or exists(select from public.companies where id=c)
    or exists(select from public.company_members where company_id=c)
    or exists(select from public.jobs where id=booking)
 then raise exception 'Second shop can read first shop data or lost own access'; end if;
 begin
   perform public.accept_terms(c,'unauthorized');
   raise exception 'Cross-shop terms change allowed';
 exception when raise_exception then if sqlerrm <> 'not an owner' then raise; end if; end;
 begin
   update public.jobs set summary='unauthorized' where id=booking;
   if found then raise exception 'Cross-shop booking edit allowed'; end if;
 exception when insufficient_privilege then null; end;
 reset role;
 if not exists(select from public.jobs where id=booking and summary='Fixture visit')
    or not exists(select from public.companies where id=c and terms_accepted_by=u and terms_version='fixture-v2')
 then raise exception 'Original booking or terms changed'; end if;
end $$;
rollback;
