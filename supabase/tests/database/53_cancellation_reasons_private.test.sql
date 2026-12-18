-- Why a booking was cancelled is for the worker and our team only: anyone at
-- the business can still see the booking and that it was cancelled, but not
-- the reason, and a worker reads only their own reasons, through
-- my_cancellation_reasons().
begin;
create extension if not exists pgtap with schema extensions;

select plan(12);

insert into public.jurisdictions (code, name) values ('NSW', 'New South Wales')
on conflict (code) do nothing;
insert into public.categories (id, code, name) values
  ('e5311111-0000-0000-0000-000000000001', 'pgtap_53_cleaner', 'PGTAP 53 cleaner');

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('53111111-1111-1111-1111-111111111111', 'worker.a@pgtap53.test', now(), '{}'),
  ('53222222-2222-2222-2222-222222222222', 'worker.b@pgtap53.test', now(), '{}'),
  ('53611111-1111-1111-1111-111111111111', 'owner@pgtap53.test', now(), '{"signup_role": "business_user"}'),
  ('53633333-3333-3333-3333-333333333333', 'supervisor@pgtap53.test', now(), '{"signup_role": "business_user"}');

select id as worker_a from public.workers where profile_id = '53111111-1111-1111-1111-111111111111' \gset
select id as worker_b from public.workers where profile_id = '53222222-2222-2222-2222-222222222222' \gset
update public.workers set status = 'active' where id in (:'worker_a', :'worker_b');

insert into public.businesses (id, abn, legal_name, trading_name, abn_status, abr_checked_at, status,
  account_terms_approved, created_by) values
  ('b5311111-0000-0000-0000-000000000001', '53111111111', 'PGTAP 53 PTY LTD', 'Fifty-three', 'active', now(),
   'approved', true, '53611111-1111-1111-1111-111111111111');
insert into public.business_users (id, business_id, profile_id, role, accepted_at) values
  ('c5311111-0000-0000-0000-000000000001', 'b5311111-0000-0000-0000-000000000001', '53611111-1111-1111-1111-111111111111', 'owner', now()),
  ('c5333333-0000-0000-0000-000000000003', 'b5311111-0000-0000-0000-000000000001', '53633333-3333-3333-3333-333333333333', 'supervisor', now());
insert into public.sites (id, business_id, name, address_line1, suburb, state, postcode, lat, lng) values
  ('d5311111-0000-0000-0000-000000000001', 'b5311111-0000-0000-0000-000000000001', 'Depot',
   '1 Test St', 'Parramatta', 'NSW', '2150', -33.81, 151.00);
insert into public.business_user_sites (business_user_id, site_id)
values ('c5333333-0000-0000-0000-000000000003', 'd5311111-0000-0000-0000-000000000001');

insert into public.jobs (id, business_id, site_id, category_id, status, posted_at, no_known_hazards) values
  ('f5311111-0000-0000-0000-000000000001', 'b5311111-0000-0000-0000-000000000001',
   'd5311111-0000-0000-0000-000000000001', 'e5311111-0000-0000-0000-000000000001', 'posted', now(), true);
insert into public.shifts (id, job_id, starts_at, ends_at, headcount, status) values
  ('a5311111-0000-0000-0000-000000000001', 'f5311111-0000-0000-0000-000000000001',
   now() + interval '2 days', now() + interval '2 days 4 hours', 2, 'open');
-- Worker A cancelled, saying why; our team took worker B off.
insert into public.assignments (id, shift_id, worker_id, status, cancelled_at, cancellation_reason) values
  ('95311111-0000-0000-0000-000000000001', 'a5311111-0000-0000-0000-000000000001', :'worker_a',
   'cancelled_by_worker', now(), 'I''m sick: flu'),
  ('95322222-0000-0000-0000-000000000002', 'a5311111-0000-0000-0000-000000000001', :'worker_b',
   'cancelled_by_admin', now(), 'Your account is on hold.');

select is(
  (select array_agg(c.column_name::text order by c.ordinal_position)
   from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = 'assignments'
     and c.column_name <> 'cancellation_reason'
     and not has_column_privilege('authenticated', 'public.assignments', c.column_name, 'select')),
  null,
  'signed-in people can read every column of a booking but the reason (a new column needs its own grant)'
);
select ok(
  not has_column_privilege('authenticated', 'public.assignments', 'cancellation_reason', 'select'),
  'signed-in people can''t read the reason a booking was cancelled'
);
select ok(
  not has_function_privilege('anon', 'public.my_cancellation_reasons(uuid[])', 'execute'),
  'nobody signed out can ask for cancellation reasons'
);

set local role authenticated;

-- The business's owner.
select set_config('request.jwt.claims', '{"sub": "53611111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select is(
  (select array_agg(status::text order by status::text) from public.assignments
   where shift_id = 'a5311111-0000-0000-0000-000000000001'),
  array['cancelled_by_admin', 'cancelled_by_worker'],
  'the business still sees its bookings and that they were cancelled'
);
select throws_ok(
  $$ select cancellation_reason from public.assignments where shift_id = 'a5311111-0000-0000-0000-000000000001' $$,
  '42501', null,
  'the business can''t read why a worker cancelled or was taken off'
);
select throws_ok(
  $$ select * from public.assignments $$,
  '42501', null,
  'nor through the whole row'
);
select is(
  (select count(*)::int from public.my_cancellation_reasons(array[
    '95311111-0000-0000-0000-000000000001', '95322222-0000-0000-0000-000000000002']::uuid[])),
  0,
  'nor through the workers'' function'
);

-- The site's supervisor.
select set_config('request.jwt.claims', '{"sub": "53633333-3333-3333-3333-333333333333", "role": "authenticated"}', true);
select is(
  (select count(*)::int from public.assignments where shift_id = 'a5311111-0000-0000-0000-000000000001'),
  2,
  'the site''s supervisor sees the bookings'
);
select throws_ok(
  $$ select cancellation_reason from public.assignments where shift_id = 'a5311111-0000-0000-0000-000000000001' $$,
  '42501', null,
  'but not why they were cancelled'
);

-- Worker A.
select set_config('request.jwt.claims', '{"sub": "53111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select results_eq(
  $$ select assignment_id, reason from public.my_cancellation_reasons(array[
       '95311111-0000-0000-0000-000000000001', '95322222-0000-0000-0000-000000000002']::uuid[]) $$,
  $$ values ('95311111-0000-0000-0000-000000000001'::uuid, 'I''m sick: flu'::text) $$,
  'a worker reads the reasons on their own bookings, and only theirs'
);
select throws_ok(
  $$ select cancellation_reason from public.assignments $$,
  '42501', null,
  'and only through the function'
);

-- Worker B.
select set_config('request.jwt.claims', '{"sub": "53222222-2222-2222-2222-222222222222", "role": "authenticated"}', true);
select is(
  (select reason from public.my_cancellation_reasons(array['95322222-0000-0000-0000-000000000002']::uuid[])),
  'Your account is on hold.',
  'a worker our team took off a shift reads our team''s reason'
);

reset role;

select * from finish();
rollback;
