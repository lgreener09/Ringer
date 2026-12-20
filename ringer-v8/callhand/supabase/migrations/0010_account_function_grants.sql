-- Only signed-in accounts and backend services use these functions.
revoke execute on function public.create_company(text,text,text,text,text),
 public.accept_terms(uuid,text),public.is_member(uuid) from public,anon;
grant execute on function public.create_company(text,text,text,text,text),
 public.accept_terms(uuid,text),public.is_member(uuid) to authenticated,service_role;
