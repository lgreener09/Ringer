-- DRAFT ONLY: customer SMS delivery tracking schema.
-- Do not apply to production until the sender and signed callback are implemented.
-- Apply and verify in an isolated database before rollout.
-- IMPORTANT: Dec 25 inspection found sandbox already has send_state and provider_sid,
-- while production does not. Reconcile these existing sandbox fields and their
-- semantics with delivery_status/twilio_sid before applying this draft anywhere.
-- This draft is NOT a ready-to-run migration against the existing sandbox.
begin;

alter table public.customer_texts
  add column if not exists delivery_status text,
  add column if not exists twilio_sid text,
  add column if not exists attempted_at timestamptz,
  add column if not exists resolved_at timestamptz,
  add column if not exists last_error_code text,
  add column if not exists claim_token uuid,
  add column if not exists claim_expires_at timestamptz;

-- Existing insert-first rows may represent accepted, failed, or uncertain sends.
-- Do not mark them as delivered.
update public.customer_texts
set delivery_status = 'unknown'
where delivery_status is null;

alter table public.customer_texts
  alter column delivery_status set default 'pending',
  alter column delivery_status set not null;

alter table public.customer_texts
  add constraint customer_texts_delivery_status_check
  check (delivery_status in (
    'pending', 'sending', 'accepted', 'delivered',
    'failed', 'unknown', 'cancelled'
  ));

create unique index if not exists customer_texts_twilio_sid_unique
  on public.customer_texts (twilio_sid) where twilio_sid is not null;

create index if not exists customer_texts_unresolved_idx
  on public.customer_texts (company_id, delivery_status, created_at)
  where delivery_status in ('pending', 'sending', 'unknown', 'failed');

-- Existing RLS remains unchanged; review grants and policies before rollout.
commit;
