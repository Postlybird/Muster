-- Honest results (Audit 04): a call-out's reach counts the workers its
-- offer was delivered to, however many there are, and only our team can
-- try a message that couldn't be sent again.
begin;
create extension if not exists pgtap with schema extensions;

select plan(8);

insert into public.jurisdictions (code, name) values ('NSW', 'New South Wales')
on conflict (code) do nothing;
insert into public.categories (id, code, name) values
  ('e4444444-0000-0000-0000-000000000001', 'pgtap_honest', 'PGTAP honest');

-- 35 workers, a business owner and an admin.
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
select ('44000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid,
  'worker' || n || '@pgtap.test', now(), '{}'
from generate_series(1, 35) as n;
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('44111111-1111-1111-1111-111111111111', 'owner@pgtap.test', now(), '{"signup_role": "business_user"}'),
  ('44444444-4444-4444-4444-444444444444', 'admin@pgtap.test', now(), '{}');
update public.profiles set role = 'admin' where id = '44444444-4444-4444-4444-444444444444';

insert into public.businesses (id, abn, legal_name, abn_status, abr_checked_at, status,
  account_terms_approved, created_by) values
  ('44b00000-0000-0000-0000-000000000001', '44444444444', 'PGTAP HONEST PTY LTD', 'active', now(),
   'approved', true, '44111111-1111-1111-1111-111111111111');
insert into public.business_users (business_id, profile_id, role, accepted_at) values
  ('44b00000-0000-0000-0000-000000000001', '44111111-1111-1111-1111-111111111111', 'owner', now());
insert into public.sites (id, business_id, name, address_line1, suburb, state, postcode, lat, lng) values
  ('44d00000-0000-0000-0000-000000000001', '44b00000-0000-0000-0000-000000000001', 'Depot',
   '1 Secret St', 'Parramatta', 'NSW', '2150', -33.81, 151.00);
insert into public.jobs (id, business_id, site_id, category_id, status, posted_at, no_known_hazards,
  fill_mode, type) values
  ('44f00000-0000-0000-0000-000000000001', '44b00000-0000-0000-0000-000000000001',
   '44d00000-0000-0000-0000-000000000001', 'e4444444-0000-0000-0000-000000000001', 'posted',
   now() - interval '30 minutes', true, 'auto', 'urgent');
insert into public.shifts (id, job_id, starts_at, ends_at, headcount) values
  ('44a00000-0000-0000-0000-000000000001', '44f00000-0000-0000-0000-000000000001',
   now() + interval '2 hours', now() + interval '6 hours', 2),
  ('44a00000-0000-0000-0000-000000000002', '44f00000-0000-0000-0000-000000000001',
   now() + interval '1 day 2 hours', now() + interval '1 day 6 hours', 1);

-- A call-out emailed to 30 workers, every one delivered (some after a
-- retry), and one of them offered both shifts; 5 more still waiting.
insert into public.notifications (profile_id, template, title, body, message, shift_ids,
  sent_at, delivered_at, delivered_by, attempts)
select ('44000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'urgent_offer', 't', 'b', 'm',
  array['44a00000-0000-0000-0000-000000000001'::uuid], now(), now(), '{email}', 1 + n % 3
from generate_series(1, 30) as n;
insert into public.notifications (profile_id, template, title, body, message, shift_ids,
  sent_at, delivered_at, delivered_by, attempts) values
  ('44000000-0000-0000-0000-000000000001', 'urgent_offer', 't', 'b', 'm',
   array['44a00000-0000-0000-0000-000000000002'::uuid], now(), now(), '{email}', 1);
insert into public.notifications (profile_id, template, title, body, message, shift_ids, attempts, last_error)
select ('44000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'urgent_offer', 't', 'b', 'm',
  array['44a00000-0000-0000-0000-000000000001'::uuid], 1, 'email: busy'
from generate_series(31, 35) as n;
-- A message that couldn't be sent, and one that was.
insert into public.notifications (id, profile_id, template, title, body, message, sent_at,
  gave_up_at, delivered_at, last_error, attempts) values
  ('44c00000-0000-0000-0000-000000000001', '44111111-1111-1111-1111-111111111111', 'activated',
   't', 'b', 'm', now(), now(), null, 'email: no such address', 1),
  ('44c00000-0000-0000-0000-000000000002', '44111111-1111-1111-1111-111111111111', 'activated',
   't', 'b', 'm', now(), null, now(), null, 1);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "44111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select is(
  public.job_callout_reach('44f00000-0000-0000-0000-000000000001'), 30,
  'a call-out emailed to 30 workers shows it reached 30, each counted once'
);
select throws_ok(
  $$ select public.retry_notification('44c00000-0000-0000-0000-000000000001') $$,
  '42501', null, 'only our team tries a message again'
);

reset role;
select results_eq(
  $$ select reach from public.flag_unfilled_callouts() where job_id = '44f00000-0000-0000-0000-000000000001' $$,
  $$ values (30) $$,
  'the "not filled" alert quotes the same count'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "44444444-4444-4444-4444-444444444444", "role": "authenticated", "aal": "aal2"}', true);
select ok(
  public.retry_notification('44c00000-0000-0000-0000-000000000001'),
  'our team tries a message that couldn''t be sent again'
);
reset role;
select results_eq(
  $$ select sent_at is null, gave_up_at is null, claimed_until is null, send_after <= now()
     from public.notifications where id = '44c00000-0000-0000-0000-000000000001' $$,
  $$ values (true, true, true, true) $$,
  'it''s due to be sent now'
);
set local role authenticated;
select ok(
  not public.retry_notification('44c00000-0000-0000-0000-000000000002'),
  'not one that was sent'
);
reset role;
select is(
  (select sent_at is not null from public.notifications where id = '44c00000-0000-0000-0000-000000000002'),
  true,
  'which stays as it was'
);
select ok(
  not has_function_privilege('anon', 'public.retry_notification(uuid)', 'execute'),
  'nobody signed out can'
);

select * from finish();
rollback;
