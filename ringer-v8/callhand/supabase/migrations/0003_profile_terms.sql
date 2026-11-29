-- Shop profile (what each shop's receptionist knows) and terms-of-service acceptance.

alter table companies
  add column if not exists services_offered text,       -- "Drain cleaning, water heaters, sump pumps, bathroom renos"
  add column if not exists services_not_offered text,   -- "No septic, no commercial, no gas fitting"
  add column if not exists pricing_policy text,         -- "$120 call-out fee, credited toward the repair. No quotes by phone."
  add column if not exists payment_methods text,        -- "Debit, credit, e-transfer"
  add column if not exists warranty text,               -- "1 year on labour"
  add column if not exists emergency_notes text,        -- shop's own extra emergency rules
  add column if not exists faq jsonb not null default '[]', -- [{ "q": "...", "a": "..." }]
  add column if not exists terms_version text,
  add column if not exists terms_accepted_at timestamptz,
  add column if not exists terms_accepted_by uuid references auth.users(id);

-- Owners can edit their profile; terms columns are set only by create_company / accept_terms.
grant update (services_offered, services_not_offered, pricing_policy, payment_methods, warranty, emergency_notes, faq)
  on companies to authenticated;

-- Sign-up now records which terms version the owner accepted, and when.
drop function if exists create_company(text, text, text, text);
create or replace function create_company(p_name text, p_slug text, p_trade_pack text, p_owner_phone text, p_terms_version text)
returns uuid language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if p_terms_version is null or length(p_terms_version) = 0 then raise exception 'terms must be accepted'; end if;
  insert into companies (name, slug, trade_pack, owner_phone, oncall_phone, reply_from_name, terms_version, terms_accepted_at, terms_accepted_by)
  values (p_name, p_slug, p_trade_pack, p_owner_phone, p_owner_phone, p_name, p_terms_version, now(), auth.uid())
  returning id into cid;
  insert into company_members (company_id, user_id, role) values (cid, auth.uid(), 'owner');
  return cid;
end $$;

-- Re-accept when the terms change.
create or replace function accept_terms(p_company uuid, p_terms_version text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_member(p_company) then raise exception 'not a member'; end if;
  update companies set terms_version = p_terms_version, terms_accepted_at = now(), terms_accepted_by = auth.uid()
  where id = p_company;
end $$;
