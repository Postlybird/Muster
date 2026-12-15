-- A worker's hours across their shifts, as their pay reads them (owner,
-- 15/12/2026): rejected hours count as none, each booking keeps its own
-- daily limit, and a run holds hours while the worker's earlier-booked
-- hours that week aren't settled. The hours are for the server only.
begin;
create extension if not exists pgtap with schema extensions;

select plan(8);

insert into public.jurisdictions (code, name) values ('NSW', 'New South Wales')
on conflict (code) do nothing;
insert into public.categories (id, code, name) values
  ('e1111111-0000-0000-0000-000000000001', 'pgtap_hours', 'PGTAP hours');
insert into public.rate_cards (id, category_id, base_rate_cents, effective_from) values
  ('e9999999-0000-0000-0000-000000000009', 'e1111111-0000-0000-0000-000000000001', 2884, '2026-01-01');

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'worker.a@pgtap.test', now(), '{}'),
  ('22222222-2222-2222-2222-222222222222', 'worker.b@pgtap.test', now(), '{}'),
  ('33333333-3333-3333-3333-333333333333', 'worker.c@pgtap.test', now(), '{}'),
  ('61111111-1111-1111-1111-111111111111', 'owner@pgtap.test', now(), '{"signup_role": "business_user"}');
select id as worker_a from public.workers where profile_id = '11111111-1111-1111-1111-111111111111' \gset
select id as worker_b from public.workers where profile_id = '22222222-2222-2222-2222-222222222222' \gset
select id as worker_c from public.workers where profile_id = '33333333-3333-3333-3333-333333333333' \gset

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

select (date_trunc('week', now() at time zone 'Australia/Sydney')::date - 7) as last_monday \gset
select (:'last_monday'::date + 14) as next_monday \gset

-- Last week, booked in this order. Worker A: L0 the week before, queried;
-- L1 Monday, approved; L2 Tuesday, rejected; L3 Wednesday, queried; L4
-- Thursday, approved; L5 rostered Friday 10 pm to 6 am, started at 12:30
-- am Saturday, approved, with no daily limit of its own. Worker B: B1
-- Monday, no hours yet; B2 Tuesday, approved. 8-hour days have a
-- 30-minute break.
insert into public.shifts (id, job_id, starts_at, ends_at, break_minutes, headcount, status)
select id::uuid, 'f1111111-0000-0000-0000-000000000001',
  (:'last_monday'::date + day + start) at time zone 'Australia/Sydney',
  (:'last_monday'::date + day + finish) at time zone 'Australia/Sydney', break, 1, 'completed'
from (values
  ('a0000000-0000-0000-0000-000000000000', -5, time '07:00', interval '15:30', 30),
  ('a1111111-0000-0000-0000-000000000001', 0, time '07:00', interval '15:30', 30),
  ('a2222222-0000-0000-0000-000000000002', 1, time '07:00', interval '15:30', 30),
  ('a3333333-0000-0000-0000-000000000003', 2, time '07:00', interval '15:30', 30),
  ('a4444444-0000-0000-0000-000000000004', 3, time '07:00', interval '15:30', 30),
  ('a5555555-0000-0000-0000-000000000005', 4, time '22:00', interval '30:00', 0),
  ('ab111111-0000-0000-0000-000000000001', 0, time '07:00', interval '15:30', 30),
  ('ab222222-0000-0000-0000-000000000002', 1, time '07:00', interval '15:30', 30)
) as s (id, day, start, finish, break);
insert into public.assignments (id, shift_id, worker_id, status, created_at)
select id::uuid, shift_id::uuid, worker_id::uuid, 'confirmed', now() - make_interval(days => ago)
from (values
  ('90000000-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000000', :'worker_a', 40),
  ('91111111-0000-0000-0000-000000000001', 'a1111111-0000-0000-0000-000000000001', :'worker_a', 30),
  ('92222222-0000-0000-0000-000000000002', 'a2222222-0000-0000-0000-000000000002', :'worker_a', 29),
  ('93333333-0000-0000-0000-000000000003', 'a3333333-0000-0000-0000-000000000003', :'worker_a', 28),
  ('94444444-0000-0000-0000-000000000004', 'a4444444-0000-0000-0000-000000000004', :'worker_a', 27),
  ('95555555-0000-0000-0000-000000000005', 'a5555555-0000-0000-0000-000000000005', :'worker_a', 26),
  ('9b111111-0000-0000-0000-000000000001', 'ab111111-0000-0000-0000-000000000001', :'worker_b', 30),
  ('9b222222-0000-0000-0000-000000000002', 'ab222222-0000-0000-0000-000000000002', :'worker_b', 29)
) as x (id, shift_id, worker_id, ago);
insert into public.assignment_rates (assignment_id, rate_card_id, cost_rules, pay_hourly_cents,
  bill_hourly_cents, estimate_pay_cents, estimate_bill_cents, estimate_margin_cents)
select x.id, 'e9999999-0000-0000-0000-000000000009',
  case when x.id = '95555555-0000-0000-0000-000000000005' then '{}'::jsonb
    else '{"card": {"award": {"overtimeAfterMinutes": 480}}}'::jsonb end,
  3605, 3605, 28840, 28840, 0
from public.assignments x where x.shift_id in (select id from public.shifts
  where job_id = 'f1111111-0000-0000-0000-000000000001');
insert into public.timesheets (assignment_id, worker_id, job_id, start_at, finish_at, break_minutes,
  status, approve_by)
select x.id, x.worker_id, 'f1111111-0000-0000-0000-000000000001',
  case when x.id = '95555555-0000-0000-0000-000000000005' then s.starts_at + interval '150 minutes'
    else s.starts_at end,
  s.ends_at, s.break_minutes, v.status::public.timesheet_status, now()
from (values
  ('90000000-0000-0000-0000-000000000000', 'disputed'),
  ('91111111-0000-0000-0000-000000000001', 'approved'),
  ('92222222-0000-0000-0000-000000000002', 'rejected'),
  ('93333333-0000-0000-0000-000000000003', 'disputed'),
  ('94444444-0000-0000-0000-000000000004', 'approved'),
  ('95555555-0000-0000-0000-000000000005', 'auto_approved'),
  ('9b222222-0000-0000-0000-000000000002', 'adjusted')
) as v (id, status)
join public.assignments x on x.id = v.id::uuid
join public.shifts s on s.id = x.shift_id;

select results_eq(
  format($$ select assignment_id, day, minutes, settled, daily_limit
     from public.worker_booked_hours(array[%L]::uuid[], %L, %L) order by booked_at $$,
    :'worker_a', :'last_monday'::date::timestamp at time zone 'Australia/Sydney',
    (:'last_monday'::date + 7)::timestamp at time zone 'Australia/Sydney'),
  format($$ values
    ('91111111-0000-0000-0000-000000000001'::uuid, %1$L::date, 480, true, 480),
    ('93333333-0000-0000-0000-000000000003'::uuid, %1$L::date + 2, 480, false, 480),
    ('94444444-0000-0000-0000-000000000004'::uuid, %1$L::date + 3, 480, true, 480),
    ('95555555-0000-0000-0000-000000000005'::uuid, %1$L::date + 5, 330, true,
      round(public.setting_numeric('daily_overtime_after_hours', 7.6) * 60)::integer) $$,
    :'last_monday'),
  'A worker''s hours: the timesheet''s, on the day they started, and none for rejected ones'
);
select results_eq(
  format($$ select day, minutes, settled from public.worker_booked_hours(array[%L]::uuid[], %L, %L)
     where assignment_id = '9b111111-0000-0000-0000-000000000001' $$,
    :'worker_b', :'last_monday'::date::timestamp at time zone 'Australia/Sydney',
    (:'last_monday'::date + 7)::timestamp at time zone 'Australia/Sydney'),
  format($$ values (%L::date, 480, false) $$, :'last_monday'),
  'With no hours in yet, the roster''s'
);

-- Next week, worker C is booked 8 hours Monday to Thursday on rates with an
-- 8-hour day; a 7.6-hour Friday on rates with a 7.6-hour day goes past 38
-- hours, as each day counts up to its own limit.
insert into public.shifts (id, job_id, starts_at, ends_at, break_minutes, headcount)
select id::uuid, 'f1111111-0000-0000-0000-000000000001',
  (:'next_monday'::date + day + start) at time zone 'Australia/Sydney',
  (:'next_monday'::date + day + finish) at time zone 'Australia/Sydney', break, 1
from (values
  ('ac000000-0000-0000-0000-000000000000', 0, time '07:00', time '15:30', 30),
  ('ac111111-0000-0000-0000-000000000001', 1, time '07:00', time '15:30', 30),
  ('ac222222-0000-0000-0000-000000000002', 2, time '07:00', time '15:30', 30),
  ('ac333333-0000-0000-0000-000000000003', 3, time '07:00', time '15:30', 30),
  ('ac444444-0000-0000-0000-000000000004', 4, time '07:00', time '14:36', 0)
) as s (id, day, start, finish, break);
insert into public.assignments (id, shift_id, worker_id)
select ('9c' || substr(s.id::text, 3))::uuid, s.id, :'worker_c'
from public.shifts s where s.id in ('ac000000-0000-0000-0000-000000000000',
  'ac111111-0000-0000-0000-000000000001', 'ac222222-0000-0000-0000-000000000002',
  'ac333333-0000-0000-0000-000000000003');
insert into public.assignment_rates (assignment_id, rate_card_id, cost_rules, pay_hourly_cents,
  bill_hourly_cents, estimate_pay_cents, estimate_bill_cents, estimate_margin_cents)
select x.id, 'e9999999-0000-0000-0000-000000000009',
  '{"card": {"award": {"overtimeAfterMinutes": 480}}}', 3605, 3605, 28840, 28840, 0
from public.assignments x where x.worker_id = :'worker_c';
insert into public.shift_pay (shift_id, hourly_cents, estimate_cents, rate_card_id, cost_rules,
  bill_hourly_cents, estimate_bill_cents, estimate_margin_cents)
values ('ac444444-0000-0000-0000-000000000004', 3435, 26106, 'e9999999-0000-0000-0000-000000000009',
  '{"card": {"award": {"overtimeAfterMinutes": 456}}}', 3435, 26106, 0);
select ok(
  public.overtime_from_other_shifts(:'worker_c', 'ac444444-0000-0000-0000-000000000004'),
  'Each earlier day counts towards the week up to its own limit'
);

select ok(
  not has_function_privilege('authenticated', 'public.worker_booked_hours(uuid[], timestamptz, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.pay_run_held(timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.pay_waits_on_earlier_hours(uuid)', 'execute'),
  'Nobody signed in reads other people''s hours'
);

-- The run for last week.
select (:'last_monday'::date + 7)::timestamp at time zone 'Australia/Sydney' as until \gset
select results_eq(
  format($$ select assignment_id from public.pay_run_candidates(%L)
     where kind = 'hours' and assignment_id in (select id from public.assignments
       where worker_id in (%L, %L)) order by assignment_id $$, :'until', :'worker_a', :'worker_b'),
  $$ values ('91111111-0000-0000-0000-000000000001'::uuid) $$,
  'A run holds hours while earlier-booked hours that week are queried or not in yet'
);
select results_eq(
  format($$ select t.assignment_id from public.pay_run_held(%L) h
     join public.timesheets t on t.id = h.timesheet_id
     where t.worker_id in (%L, %L) order by t.assignment_id $$, :'until', :'worker_a', :'worker_b'),
  $$ values ('94444444-0000-0000-0000-000000000004'::uuid),
       ('95555555-0000-0000-0000-000000000005'::uuid),
       ('9b222222-0000-0000-0000-000000000002'::uuid) $$,
  'and says which'
);

update public.timesheets set status = 'approved'
where assignment_id = '93333333-0000-0000-0000-000000000003';
update public.assignments set status = 'no_show'
where id = '9b111111-0000-0000-0000-000000000001';
select results_eq(
  format($$ select assignment_id from public.pay_run_candidates(%L)
     where kind = 'hours' and assignment_id in (select id from public.assignments
       where worker_id in (%L, %L)) order by assignment_id $$, :'until', :'worker_a', :'worker_b'),
  $$ values ('91111111-0000-0000-0000-000000000001'::uuid),
       ('93333333-0000-0000-0000-000000000003'::uuid),
       ('94444444-0000-0000-0000-000000000004'::uuid),
       ('95555555-0000-0000-0000-000000000005'::uuid),
       ('9b222222-0000-0000-0000-000000000002'::uuid) $$,
  'Once those are settled, the held hours go in'
);
select is_empty(
  format($$ select * from public.pay_run_held(%L) h join public.timesheets t on t.id = h.timesheet_id
     where t.worker_id in (%L, %L) $$, :'until', :'worker_a', :'worker_b'),
  'and nothing is held'
);

select * from finish();
rollback;
