-- Rest between shifts (owner, 16/12/2026): a worker has at least 10 hours
-- off between one shift and the next, whoever they're for. Booking refuses
-- a shift that would leave less, and says why, before anything else about
-- the worker; the setting can change it or turn it off.
begin;
create extension if not exists pgtap with schema extensions;

select plan(9);

insert into public.jurisdictions (code, name) values ('NSW', 'New South Wales')
on conflict (code) do nothing;
insert into public.categories (id, code, name) values
  ('e1111111-0000-0000-0000-000000000001', 'pgtap_rest_labourer', 'PGTAP rest labourer');
insert into public.rate_cards (id, category_id, base_rate_cents, effective_from) values
  ('e9999999-0000-0000-0000-000000000009', 'e1111111-0000-0000-0000-000000000001', 2748, '2026-01-01');

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'worker.a@pgtap.test', now(), '{}'),
  ('61111111-1111-1111-1111-111111111111', 'owner@pgtap.test', now(), '{"signup_role": "business_user"}');
select id as worker_a from public.workers where profile_id = '11111111-1111-1111-1111-111111111111' \gset
update public.workers set status = 'active' where id = :'worker_a';

insert into public.businesses (id, abn, legal_name, trading_name, abn_status, abr_checked_at, status,
  account_terms_approved, created_by) values
  ('b1111111-0000-0000-0000-000000000001', '11111111111', 'PGTAP ONE PTY LTD', 'One', 'active', now(),
   'approved', true, '61111111-1111-1111-1111-111111111111');
insert into public.sites (id, business_id, name, address_line1, suburb, state, postcode, lat, lng) values
  ('d1111111-0000-0000-0000-000000000001', 'b1111111-0000-0000-0000-000000000001', 'Depot',
   '1 Test St', 'Parramatta', 'NSW', '2150', -33.81, 151.00);

-- A day three days from now (Sydney): the worker is booked 8 am to 2 pm.
-- Then, first in: Y from 8 pm (6 hours later); Z from midnight (10 hours
-- later); C from noon (overlapping); E from 8 pm the night before (9 hours
-- before the morning, and matching has marked them ineligible). And P, a
-- job the business picks for, from 6 pm.
select ((now() at time zone 'Australia/Sydney')::date + 3) as d \gset
insert into public.jobs (id, business_id, site_id, category_id, status, posted_at, no_known_hazards,
  fill_mode) values
  ('f0000000-0000-0000-0000-000000000000', 'b1111111-0000-0000-0000-000000000001',
   'd1111111-0000-0000-0000-000000000001', 'e1111111-0000-0000-0000-000000000001', 'posted', now(), true, 'auto'),
  ('f1111111-0000-0000-0000-000000000001', 'b1111111-0000-0000-0000-000000000001',
   'd1111111-0000-0000-0000-000000000001', 'e1111111-0000-0000-0000-000000000001', 'posted', now(), true, 'auto'),
  ('f2222222-0000-0000-0000-000000000002', 'b1111111-0000-0000-0000-000000000001',
   'd1111111-0000-0000-0000-000000000001', 'e1111111-0000-0000-0000-000000000001', 'posted', now(), true, 'pick');
insert into public.shifts (id, job_id, starts_at, ends_at, headcount) values
  ('a0000000-0000-0000-0000-000000000000', 'f0000000-0000-0000-0000-000000000000',
   (:'d'::date + time '08:00') at time zone 'Australia/Sydney',
   (:'d'::date + time '14:00') at time zone 'Australia/Sydney', 1),
  ('a1111111-0000-0000-0000-00000000000e', 'f1111111-0000-0000-0000-000000000001',
   (:'d'::date - 1 + time '20:00') at time zone 'Australia/Sydney',
   (:'d'::date - 1 + time '23:00') at time zone 'Australia/Sydney', 1),
  ('a1111111-0000-0000-0000-00000000000c', 'f1111111-0000-0000-0000-000000000001',
   (:'d'::date + time '12:00') at time zone 'Australia/Sydney',
   (:'d'::date + time '16:00') at time zone 'Australia/Sydney', 1),
  ('a1111111-0000-0000-0000-00000000000a', 'f1111111-0000-0000-0000-000000000001',
   (:'d'::date + time '20:00') at time zone 'Australia/Sydney',
   (:'d'::date + time '23:00') at time zone 'Australia/Sydney', 1),
  ('a1111111-0000-0000-0000-00000000000b', 'f1111111-0000-0000-0000-000000000001',
   (:'d'::date + 1 + time '00:00') at time zone 'Australia/Sydney',
   (:'d'::date + 1 + time '04:00') at time zone 'Australia/Sydney', 1),
  ('a2222222-0000-0000-0000-000000000002', 'f2222222-0000-0000-0000-000000000002',
   (:'d'::date + time '18:00') at time zone 'Australia/Sydney',
   (:'d'::date + time '22:00') at time zone 'Australia/Sydney', 1);
insert into public.shift_pay (shift_id, hourly_cents, estimate_cents, rate_card_id, cost_rules,
  bill_hourly_cents, estimate_bill_cents, estimate_margin_cents)
select s.id, 3435, 13740, 'e9999999-0000-0000-0000-000000000009', '{"pgtap": true}', 5301, 21204, 4242
from public.shifts s where s.job_id in ('f1111111-0000-0000-0000-000000000001',
  'f2222222-0000-0000-0000-000000000002');
insert into public.shift_matches (shift_id, worker_id, eligible, visible_from)
select s.id, :'worker_a', s.id <> 'a1111111-0000-0000-0000-00000000000e', now() - interval '1 minute'
from public.shifts s where s.job_id in ('f1111111-0000-0000-0000-000000000001',
  'f2222222-0000-0000-0000-000000000002');
insert into public.assignments (shift_id, worker_id)
values ('a0000000-0000-0000-0000-000000000000', :'worker_a');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select results_eq(
  $$ select result from public.accept_shifts(array['a1111111-0000-0000-0000-00000000000a']::uuid[]) $$,
  array['short_rest'],
  'A worker can''t take a shift starting 6 hours after another ends'
);
select results_eq(
  $$ select result from public.accept_shifts(array['a1111111-0000-0000-0000-00000000000e']::uuid[]) $$,
  array['short_rest'],
  'or one ending 9 hours before another, and that''s the reason they''re given'
);
select results_eq(
  $$ select result from public.accept_shifts(array['a1111111-0000-0000-0000-00000000000c']::uuid[]) $$,
  array['clash'],
  'An overlapping shift still clashes'
);
select results_eq(
  $$ select result from public.apply_for_shifts(array['a2222222-0000-0000-0000-000000000002']::uuid[]) $$,
  array['short_rest'],
  'Nor apply for one too close'
);
select results_eq(
  $$ select result from public.accept_shifts(array['a1111111-0000-0000-0000-00000000000b']::uuid[]) $$,
  array['booked'],
  'Exactly 10 hours off is enough'
);
reset role;

-- The business picking someone gets the same answer.
select results_eq(
  $$ select public.book_worker('a1111111-0000-0000-0000-00000000000a', '$$ || :'worker_a' || $$', false) $$,
  array['short_rest'],
  'The business can''t book them closer either'
);

-- Turned off, only clashes count.
insert into public.settings (key, value) values ('rest_between_shifts_hours', '0')
on conflict (key) do update set value = excluded.value;
select results_eq(
  $$ select public.book_worker('a1111111-0000-0000-0000-00000000000a', '$$ || :'worker_a' || $$', false) $$,
  array['booked'],
  'With no rest set, a shift that evening can be booked'
);
select is(
  (select count(*)::integer from public.assignments
   where worker_id = :'worker_a' and status = 'confirmed'),
  3,
  'Only the shifts allowed were booked'
);

select lives_ok(
  $$ insert into public.admin_flags (kind, worker_id, summary)
     values ('short_rest', '$$ || :'worker_a' || $$', 'Less than 10 hours off between shifts.') $$,
  'Our team can be told when the hours worked left less'
);

select * from finish();
rollback;
