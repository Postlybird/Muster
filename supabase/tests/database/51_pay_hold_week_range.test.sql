-- Codex's pre-pilot re-check (40): pay waits for an unsettled shift booked
-- earlier whose hours a correction could still move into the week (a
-- start can be put 4 hours before the rostered start, up to the rostered
-- finish), not only one whose hours are in it now.
begin;
create extension if not exists pgtap with schema extensions;

select plan(4);

insert into public.jurisdictions (code, name) values ('NSW', 'New South Wales')
on conflict (code) do nothing;
insert into public.categories (id, code, name) values
  ('e5151515-0000-0000-0000-000000000001', 'pgtap_week_range', 'PGTAP week range');

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('51111111-1111-1111-1111-111111111111', 'week.range@pgtap.test', now(), '{}'),
  ('51611111-1111-1111-1111-111111111111', 'week.owner@pgtap.test', now(), '{"signup_role": "business_user"}');
select id as worker from public.workers where profile_id = '51111111-1111-1111-1111-111111111111' \gset

insert into public.businesses (id, abn, legal_name, trading_name, abn_status, abr_checked_at, status,
  account_terms_approved, created_by) values
  ('b5151515-0000-0000-0000-000000000001', '51515151515', 'PGTAP WEEK PTY LTD', 'Week', 'active',
   now(), 'approved', true, '51611111-1111-1111-1111-111111111111');
insert into public.sites (id, business_id, name, address_line1, suburb, state, postcode, lat, lng) values
  ('d5151515-0000-0000-0000-000000000001', 'b5151515-0000-0000-0000-000000000001', 'Depot',
   '1 Test St', 'Parramatta', 'NSW', '2150', -33.81, 151.00);
insert into public.jobs (id, business_id, site_id, category_id, status, posted_at, no_known_hazards) values
  ('f5151515-0000-0000-0000-000000000001', 'b5151515-0000-0000-0000-000000000001',
   'd5151515-0000-0000-0000-000000000001', 'e5151515-0000-0000-0000-000000000001', 'posted',
   now() - interval '40 days', true);

-- Two weeks ago (week A) and last week (week B). O, booked first: Sunday
-- 11:30 pm to Monday 3:30 am, across the two weeks, queried. F, booked
-- after it: Friday of week A, approved. H, booked after it: Thursday of
-- week B, approved. Later, T, booked first too: Tuesday of week B, no
-- hours yet.
select (date_trunc('week', now() at time zone 'Australia/Sydney')::date - 14) as monday_a \gset
insert into public.shifts (id, job_id, starts_at, ends_at, break_minutes, headcount, status)
select id::uuid, 'f5151515-0000-0000-0000-000000000001',
  (:'monday_a'::date + day + start) at time zone 'Australia/Sydney',
  (:'monday_a'::date + day + start) at time zone 'Australia/Sydney' + length,
  0, 1, 'completed'
from (values
  ('a5151515-0000-0000-0000-00000000000a', 6, time '23:30', interval '4 hours'),
  ('a5151515-0000-0000-0000-00000000000f', 4, time '07:00', interval '7 hours 30 minutes'),
  ('a5151515-0000-0000-0000-00000000000b', 10, time '07:00', interval '4 hours'),
  ('a5151515-0000-0000-0000-00000000000c', 8, time '07:00', interval '4 hours')
) as s (id, day, start, length);
insert into public.assignments (id, shift_id, worker_id, status, created_at)
select id::uuid, shift_id::uuid, :'worker', 'confirmed', now() - make_interval(days => ago)
from (values
  ('95151515-0000-0000-0000-00000000000a', 'a5151515-0000-0000-0000-00000000000a', 30),
  ('95151515-0000-0000-0000-00000000000f', 'a5151515-0000-0000-0000-00000000000f', 20),
  ('95151515-0000-0000-0000-00000000000b', 'a5151515-0000-0000-0000-00000000000b', 20)
) as x (id, shift_id, ago);
insert into public.timesheets (assignment_id, worker_id, job_id, start_at, finish_at, break_minutes,
  status, approve_by)
select x.id, x.worker_id, 'f5151515-0000-0000-0000-000000000001', s.starts_at, s.ends_at,
  s.break_minutes, v.status::public.timesheet_status, now()
from (values
  ('95151515-0000-0000-0000-00000000000a', 'disputed'),
  ('95151515-0000-0000-0000-00000000000f', 'approved'),
  ('95151515-0000-0000-0000-00000000000b', 'approved')
) as v (id, status)
join public.assignments x on x.id = v.id::uuid
join public.shifts s on s.id = x.shift_id;

-- O's worker clocked in at 12:05 am, so for now its hours are in week B.
update public.timesheets set start_at = start_at + interval '35 minutes'
where assignment_id = '95151515-0000-0000-0000-00000000000a';

select ok(
  public.pay_waits_on_earlier_hours('95151515-0000-0000-0000-00000000000f'),
  'Pay waits for a queried Sunday-night shift that started after midnight, as it could still be the week before'
);

-- Started at 11:30 pm, so for now in week A.
update public.timesheets set start_at = start_at - interval '35 minutes'
where assignment_id = '95151515-0000-0000-0000-00000000000a';

select ok(
  public.pay_waits_on_earlier_hours('95151515-0000-0000-0000-00000000000b'),
  'and for one that started before midnight, as it could still be the week after'
);

update public.timesheets set status = 'approved'
where assignment_id = '95151515-0000-0000-0000-00000000000a';
insert into public.assignments (id, shift_id, worker_id, status, created_at) values
  ('95151515-0000-0000-0000-00000000000c', 'a5151515-0000-0000-0000-00000000000c', :'worker',
   'confirmed', now() - interval '30 days');

select ok(
  not public.pay_waits_on_earlier_hours('95151515-0000-0000-0000-00000000000f'),
  'Once its hours are settled, the week before is paid, and a booking whose hours can''t reach it doesn''t hold it'
);
select ok(
  public.pay_waits_on_earlier_hours('95151515-0000-0000-0000-00000000000b'),
  'An earlier booking with no hours yet still holds its own week'
);

select * from finish();
rollback;
