-- Where a worker's phone was when they clocked in or out is for our team's
-- records only: anyone at the business sees each clock-in, how far from the
-- site it was and why, but not the exact spot, and nobody signed in can read
-- the position back (clock() saves it).
begin;
create extension if not exists pgtap with schema extensions;

select plan(13);

insert into public.jurisdictions (code, name) values ('NSW', 'New South Wales')
on conflict (code) do nothing;
insert into public.categories (id, code, name) values
  ('e5411111-0000-0000-0000-000000000001', 'pgtap_54_cleaner', 'PGTAP 54 cleaner');
insert into public.settings (key, value) values ('geofence_radius_m', '200')
on conflict (key) do update set value = excluded.value;

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('54111111-1111-1111-1111-111111111111', 'worker@pgtap54.test', now(), '{}'),
  ('54611111-1111-1111-1111-111111111111', 'owner@pgtap54.test', now(), '{"signup_role": "business_user"}'),
  ('54633333-3333-3333-3333-333333333333', 'supervisor@pgtap54.test', now(), '{"signup_role": "business_user"}');

select id as worker from public.workers where profile_id = '54111111-1111-1111-1111-111111111111' \gset
update public.workers set status = 'active' where id = :'worker';

insert into public.businesses (id, abn, legal_name, trading_name, abn_status, abr_checked_at, status,
  account_terms_approved, created_by) values
  ('b5411111-0000-0000-0000-000000000001', '54111111111', 'PGTAP 54 PTY LTD', 'Fifty-four', 'active', now(),
   'approved', true, '54611111-1111-1111-1111-111111111111');
insert into public.business_users (id, business_id, profile_id, role, accepted_at) values
  ('c5411111-0000-0000-0000-000000000001', 'b5411111-0000-0000-0000-000000000001', '54611111-1111-1111-1111-111111111111', 'owner', now()),
  ('c5433333-0000-0000-0000-000000000003', 'b5411111-0000-0000-0000-000000000001', '54633333-3333-3333-3333-333333333333', 'supervisor', now());
insert into public.sites (id, business_id, name, address_line1, suburb, state, postcode, lat, lng) values
  ('d5411111-0000-0000-0000-000000000001', 'b5411111-0000-0000-0000-000000000001', 'Depot',
   '1 Test St', 'Parramatta', 'NSW', '2150', -33.81, 151.00);
insert into public.business_user_sites (business_user_id, site_id)
values ('c5433333-0000-0000-0000-000000000003', 'd5411111-0000-0000-0000-000000000001');

insert into public.jobs (id, business_id, site_id, category_id, status, posted_at, no_known_hazards) values
  ('f5411111-0000-0000-0000-000000000001', 'b5411111-0000-0000-0000-000000000001',
   'd5411111-0000-0000-0000-000000000001', 'e5411111-0000-0000-0000-000000000001', 'posted', now(), true);
-- Started ten minutes ago.
insert into public.shifts (id, job_id, starts_at, ends_at, headcount, status) values
  ('a5411111-0000-0000-0000-000000000001', 'f5411111-0000-0000-0000-000000000001',
   now() - interval '10 minutes', now() + interval '4 hours', 1, 'filled');
insert into public.assignments (id, shift_id, worker_id) values
  ('95411111-0000-0000-0000-000000000001', 'a5411111-0000-0000-0000-000000000001', :'worker');

select is(
  (select array_agg(c.column_name::text order by c.ordinal_position)
   from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = 'attendance_events'
     and c.column_name not in ('lat', 'lng', 'accuracy_m')
     and not has_column_privilege('authenticated', 'public.attendance_events', c.column_name, 'select')),
  null,
  'signed-in people can read every column of a clock-in but where the phone was (a new column needs its own grant)'
);
select is(
  (select array_agg(c order by c) from unnest(array['lat', 'lng', 'accuracy_m']) c
   where has_column_privilege('authenticated', 'public.attendance_events', c, 'select')),
  null,
  'signed-in people can''t read where a worker''s phone was'
);
select ok(
  not has_any_column_privilege('anon', 'public.attendance_events', 'select'),
  'nor can anyone signed out'
);

set local role authenticated;

-- The worker clocks in away from the site, saying why.
select set_config('request.jwt.claims', '{"sub": "54111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select is(
  (select row(inside, distance_m)::text from public.clock(
     '95411111-0000-0000-0000-000000000001', 'clock_in', now(), -33.81, 151.054, 15,
     'Parked at the back gate', false)),
  row(false, 4989)::text,
  'a worker clocks in with their phone''s position'
);
select is(
  (select kind::text from public.attendance_events
   where assignment_id = '95411111-0000-0000-0000-000000000001'),
  'clock_in',
  'and sees their clock-in'
);
select throws_ok(
  $$ select lat, lng, accuracy_m from public.attendance_events $$,
  '42501', null,
  'but can''t read the position back'
);

-- The business's owner.
select set_config('request.jwt.claims', '{"sub": "54611111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select results_eq(
  $$ select kind::text, distance_m, inside_geofence, reason from public.attendance_events
     where assignment_id = '95411111-0000-0000-0000-000000000001' $$,
  $$ values ('clock_in', 4989, false, 'Parked at the back gate') $$,
  'the business sees the clock-in, how far from the site it was and why'
);
select throws_ok(
  $$ select lat, lng from public.attendance_events $$,
  '42501', null,
  'but not where the worker''s phone was'
);
select throws_ok(
  $$ select accuracy_m from public.attendance_events $$,
  '42501', null,
  'or how accurate it was'
);
select throws_ok(
  $$ select * from public.attendance_events $$,
  '42501', null,
  'nor through the whole row'
);

-- The site's supervisor.
select set_config('request.jwt.claims', '{"sub": "54633333-3333-3333-3333-333333333333", "role": "authenticated"}', true);
select is(
  (select count(*)::int from public.attendance_events
   where assignment_id = '95411111-0000-0000-0000-000000000001'),
  1,
  'the site''s supervisor sees the clock-in'
);
select throws_ok(
  $$ select lat, lng from public.attendance_events $$,
  '42501', null,
  'but not where the worker''s phone was'
);

reset role;

select results_eq(
  $$ select lat, lng, accuracy_m from public.attendance_events
     where assignment_id = '95411111-0000-0000-0000-000000000001' $$,
  $$ values (-33.81::numeric, 151.054::numeric, 15) $$,
  'the position is still saved, for our team'
);

select * from finish();
rollback;
