-- Timesheets keep whole minutes, rounded in the worker's favour (owner,
-- 15/12/2026): the start rounded down and the finish rounded up (owner,
-- 16/12/2026), so the times paid always cover the times clocked. The clock
-- times themselves are kept to the second.
begin;
create extension if not exists pgtap with schema extensions;

select plan(6);

insert into public.jurisdictions (code, name) values ('NSW', 'New South Wales')
on conflict (code) do nothing;
insert into public.categories (id, code, name) values
  ('e1111111-0000-0000-0000-000000000001', 'pgtap_minutes', 'PGTAP minutes');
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
insert into public.jobs (id, business_id, site_id, category_id, status, posted_at, no_known_hazards) values
  ('f1111111-0000-0000-0000-000000000001', 'b1111111-0000-0000-0000-000000000001',
   'd1111111-0000-0000-0000-000000000001', 'e1111111-0000-0000-0000-000000000001', 'posted', now(), true);

-- Four 8-hour shifts with a 30-minute break, on the minute, one a day
-- over the last four days (like 7 am to 3 pm).
select date_trunc('minute', now()) - interval '10 hours' as s \gset
insert into public.shifts (id, job_id, starts_at, ends_at, break_minutes, headcount, status)
select id::uuid, 'f1111111-0000-0000-0000-000000000001',
  :'s'::timestamptz - make_interval(days => day),
  :'s'::timestamptz - make_interval(days => day) + interval '8 hours', 30, 1, 'filled'
from (values
  ('a1111111-0000-0000-0000-000000000001', 4),
  ('a2222222-0000-0000-0000-000000000002', 3),
  ('a3333333-0000-0000-0000-000000000003', 2),
  ('a4444444-0000-0000-0000-000000000004', 1)
) as x (id, day);
insert into public.assignments (id, shift_id, worker_id) values
  ('91111111-0000-0000-0000-000000000001', 'a1111111-0000-0000-0000-000000000001', :'worker_a'),
  ('92222222-0000-0000-0000-000000000002', 'a2222222-0000-0000-0000-000000000002', :'worker_a'),
  ('93333333-0000-0000-0000-000000000003', 'a3333333-0000-0000-0000-000000000003', :'worker_a'),
  ('94444444-0000-0000-0000-000000000004', 'a4444444-0000-0000-0000-000000000004', :'worker_a');

-- 1: in at 7:00:29, out at 3:00:31 (8 hours and 2 seconds).
-- 2: in at 7:00:31, out at 3:00:29 (2 seconds short of 8 hours).
-- 3: in early at 6:52:10, out at 3:00:00.
-- 4: in late at 7:03:20, and never out.
insert into public.attendance_events (assignment_id, kind, occurred_at, inside_geofence)
select x.assignment_id::uuid, x.kind::public.attendance_kind,
  sh.starts_at + x.offset_by, true
from (values
  ('91111111-0000-0000-0000-000000000001', 'clock_in', interval '29 seconds'),
  ('91111111-0000-0000-0000-000000000001', 'clock_out', interval '8 hours 31 seconds'),
  ('92222222-0000-0000-0000-000000000002', 'clock_in', interval '31 seconds'),
  ('92222222-0000-0000-0000-000000000002', 'clock_out', interval '8 hours 29 seconds'),
  ('93333333-0000-0000-0000-000000000003', 'clock_in', interval '-7 minutes -50 seconds'),
  ('93333333-0000-0000-0000-000000000003', 'clock_out', interval '8 hours'),
  ('94444444-0000-0000-0000-000000000004', 'clock_in', interval '3 minutes 20 seconds')
) as x (assignment_id, kind, offset_by)
join public.assignments a on a.id = x.assignment_id::uuid
join public.shifts sh on sh.id = a.shift_id
order by x.kind, x.assignment_id;

select results_eq(
  $$ select t.recorded_start - s.starts_at, t.start_at - s.starts_at,
       t.recorded_finish - s.starts_at, t.finish_at - s.starts_at, t.break_minutes::integer
     from public.timesheets t join public.assignments a on a.id = t.assignment_id
     join public.shifts s on s.id = a.shift_id
     where t.assignment_id = '91111111-0000-0000-0000-000000000001' $$,
  $$ values (interval '29 seconds', interval '0', interval '8 hours 31 seconds',
       interval '8 hours 1 minute', 30) $$,
  'a part minute is paid as a whole one, and the clock times are kept to the second'
);
select results_eq(
  $$ select t.start_at - s.starts_at, t.finish_at - s.starts_at
     from public.timesheets t join public.assignments a on a.id = t.assignment_id
     join public.shifts s on s.id = a.shift_id
     where t.assignment_id = '92222222-0000-0000-0000-000000000002' $$,
  $$ values (interval '0', interval '8 hours 1 minute') $$,
  'a late clock-in two seconds short of eight hours is paid to the minute after the clock-out'
);
select results_eq(
  $$ select t.start_at - s.starts_at, t.finish_at - s.starts_at
     from public.timesheets t join public.assignments a on a.id = t.assignment_id
     join public.shifts s on s.id = a.shift_id
     where t.assignment_id = '93333333-0000-0000-0000-000000000003' $$,
  $$ values (interval '0', interval '8 hours') $$,
  'clocking in early is paid from the rostered start'
);

select is(
  (select count(*)::integer from public.record_missing_timesheets() m where m.worker_id = :'worker_a'),
  1,
  'an hour after the shift, the clock-in with no clock-out gets its timesheet'
);
select results_eq(
  $$ select t.start_at - s.starts_at, t.finish_at - s.starts_at, t.recorded_finish
     from public.timesheets t join public.assignments a on a.id = t.assignment_id
     join public.shifts s on s.id = a.shift_id
     where t.assignment_id = '94444444-0000-0000-0000-000000000004' $$,
  $$ values (interval '3 minutes', interval '8 hours', null::timestamptz) $$,
  'with no clock-out, a late start is paid from its minute to the rostered finish'
);

select is(
  (select count(*)::integer from public.timesheets
   where worker_id = :'worker_a'
     and (start_at <> date_trunc('minute', start_at) or finish_at <> date_trunc('minute', finish_at))),
  0,
  'every timesheet starts and finishes on a whole minute'
);

select * from finish();
rollback;
