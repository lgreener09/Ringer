begin;
do $$
declare u uuid:=gen_random_uuid(); c uuid; f text;
begin
 foreach f in array array['public.create_company(text,text,text,text,text)','public.accept_terms(uuid,text)','public.is_member(uuid)']
 loop
   if has_function_privilege('anon',f,'execute') or not has_function_privilege('authenticated',f,'execute') then
     raise exception 'Unexpected grants on %',f;
   end if;
 end loop;
 insert into auth.users(id) values(u);
 perform set_config('request.jwt.claim.sub',u::text,true);
 set local role authenticated;
 c:=public.create_company('Synthetic shop',u::text,'plumbing','+14165550123','fixture-v1');
 if not public.is_member(c) or public.is_member(gen_random_uuid()) then raise exception 'Membership scope'; end if;
 perform public.accept_terms(c,'fixture-v2');
 if not exists(select from public.companies where id=c and terms_version='fixture-v2' and terms_accepted_by=u)
 then raise exception 'Missing terms record'; end if;
end $$;
rollback;
