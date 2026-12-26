-- DRAFT ONLY: customer SMS delivery tracking schema.
-- Verified in sandbox; not applied to production. Review existing migrations and deploy
-- only with the worker and signed Twilio callback in the same release.
-- Dec 25 inspection: sandbox has send_state (pending/accepted/failed/unknown)
-- and provider_sid; production lacks both. Preserve existing sandbox data.
-- Consolidate onto existing send_state/provider_sid, not parallel status columns.
begin;

alter table public.customer_texts
  add column if not exists send_state text,
  add column if not exists provider_sid text,
  add column if not exists attempted_at timestamptz,
  add column if not exists resolved_at timestamptz,
  add column if not exists last_error_code text,
  add column if not exists claim_token uuid,
  add column if not exists claim_expires_at timestamptz;

-- Legacy insert-first rows have an indeterminate delivery outcome.
-- Preserve this default: only the explicitly tracked producer inserts pending.
-- A legacy record must never become eligible for an automated send.
update public.customer_texts set send_state = 'unknown'
where send_state is null;

-- Existing sandbox CHECK only supports pending/accepted/failed/unknown.
-- Explicitly replace it with the expanded transition vocabulary.
alter table public.customer_texts
  drop constraint if exists customer_texts_send_state_check;
alter table public.customer_texts
  add constraint customer_texts_send_state_check
  check (send_state in (
    'pending', 'sending', 'accepted', 'delivered',
    'failed', 'unknown', 'cancelled'
  ));
alter table public.customer_texts
  alter column send_state set default 'unknown',
  alter column send_state set not null;

create unique index if not exists customer_texts_provider_sid_unique
  on public.customer_texts (provider_sid)
  where provider_sid is not null;

create index if not exists customer_texts_unresolved_idx
  on public.customer_texts (company_id, send_state, created_at)
  where send_state in ('pending', 'sending', 'unknown', 'failed');

-- Production currently has unnecessary client write grants on this table.
-- Preserve the authenticated member-read policy; deny anonymous access and
-- all client writes to provider status/claim fields at the grant layer.
revoke all on public.customer_texts from public, anon, authenticated;
grant select on public.customer_texts to authenticated;
grant select, insert, update on public.customer_texts to service_role;

-- Still required: atomic worker claim SQL, callback signature verification,
-- RLS/grants audit, legacy-row reconciliation and integration tests.
-- Never enable automatic retry of 'unknown' messages.
commit;
