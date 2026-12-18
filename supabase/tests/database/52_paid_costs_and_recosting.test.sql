-- Codex's re-check of findings 27 to 39, Stage 2. Paid hours' costing
-- can't change, as the payroll file reads their allowances from it (53),
-- and a costing read before another of the worker's shifts changed is done
-- again by the timesheets job, as one after a query is settled might not
-- have been (51).
begin;
create extension if not exists pgtap with schema extensions;

select plan(9);

-- Start with no runs, whatever the demo data holds (undone at the end).
delete from public.pay_run_lines;
delete from public.invoices;
delete from public.pay_runs;

insert into public.jurisdictions (code, name) values ('NSW', 'New South Wales')
on conflict (code) do nothing;
insert into public.categories (id, code, name) values
  ('e5252525-0000-0000-0000-000000000001', 'pgtap_paid_costs', 'PGTAP paid costs');

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('52111111-1111-1111-1111-111111111111', 'paid.costs@pgtap.test', now(), '{}'),
  ('52222222-2222-2222-2222-222222222222', 'recosting@pgtap.test', now(), '{}'),
  ('52611111-1111-1111-1111-111111111111', 'costs.owner@pgtap.test', now(), '{"signup_role": "business_user"}');
select id as paid_worker from public.workers where profile_id = '52111111-1111-1111-1111-111111111111' \gset
select id as worker from public.workers where profile_id = '52222222-2222-2222-2222-222222222222' \gset

insert into public.businesses (id, abn, legal_name, trading_name, abn_status, abr_checked_at, status,
  account_terms_approved, created_by) values
  ('b5252525-0000-0000-0000-000000000001', '52525252525', 'PGTAP COSTS PTY LTD', 'Costs', 'active',
   now(), 'approved', true, '52611111-1111-1111-1111-111111111111');
insert into public.sites (id, business_id, name, address_line1, suburb, state, postcode, lat, lng) values
  ('d5252525-0000-0000-0000-000000000001', 'b5252525-0000-0000-0000-000000000001', 'Depot',
   '1 Test St', 'Parramatta', 'NSW', '2150', -33.81, 151.00);
insert into public.jobs (id, business_id, site_id, category_id, status, posted_at, no_known_hazards) values
  ('f5252525-0000-0000-0000-000000000001', 'b5252525-0000-0000-0000-000000000001',
   'd5252525-0000-0000-0000-000000000001', 'e5252525-0000-0000-0000-000000000001', 'completed',
   now() - interval '40 days', true);

-- Last week. P: the first worker's Tuesday, to be paid. Q: their Thursday.
-- S and M: the second worker's Sunday and the Monday after, a week later;
-- F: their Saturday 12 days after that Monday; C: that Monday again, a
-- booking cancelled since its hours were approved.
select (date_trunc('week', now() at time zone 'Australia/Sydney')::date - 7) as last_monday \gset
insert into public.shifts (id, job_id, starts_at, ends_at, break_minutes, headcount, status)
select id::uuid, 'f5252525-0000-0000-0000-000000000001',
  (:'last_monday'::date + day + start) at time zone 'Australia/Sydney',
  (:'last_monday'::date + day + start) at time zone 'Australia/Sydney' + length,
  0, 1, 'completed'
from (values
  ('a5252525-0000-0000-0000-00000000000a', 1, time '09:00', interval '4 hours'),
  ('a5252525-0000-0000-0000-00000000000b', 3, time '09:00', interval '4 hours'),
  ('a5252525-0000-0000-0000-00000000000c', -1, time '12:00', interval '8 hours'),
  ('a5252525-0000-0000-0000-00000000000d', 0, time '06:00', interval '4 hours'),
  ('a5252525-0000-0000-0000-00000000000e', 12, time '06:00', interval '4 hours'),
  ('a5252525-0000-0000-0000-00000000000f', 0, time '06:00', interval '4 hours')
) as s (id, day, start, length);
insert into public.assignments (id, shift_id, worker_id, status) values
  ('95252525-0000-0000-0000-00000000000a', 'a5252525-0000-0000-0000-00000000000a', :'paid_worker', 'confirmed'),
  ('95252525-0000-0000-0000-00000000000b', 'a5252525-0000-0000-0000-00000000000b', :'paid_worker', 'confirmed'),
  ('95252525-0000-0000-0000-00000000000c', 'a5252525-0000-0000-0000-00000000000c', :'worker', 'confirmed'),
  ('95252525-0000-0000-0000-00000000000d', 'a5252525-0000-0000-0000-00000000000d', :'worker', 'confirmed'),
  ('95252525-0000-0000-0000-00000000000e', 'a5252525-0000-0000-0000-00000000000e', :'worker', 'confirmed'),
  ('95252525-0000-0000-0000-00000000000f', 'a5252525-0000-0000-0000-00000000000f', :'worker', 'cancelled_by_business');
-- Hours approved and costed an hour ago, last changed two hours ago.
insert into public.timesheets (id, assignment_id, worker_id, job_id, start_at, finish_at,
  break_minutes, status, approve_by, approved_at, updated_at)
select ('75252525-0000-0000-0000-00000000000' || right(x.id::text, 1))::uuid, x.id, x.worker_id,
  'f5252525-0000-0000-0000-000000000001', s.starts_at, s.ends_at, 0, 'approved', now(),
  now() - interval '2 hours', now() - interval '2 hours'
from public.assignments x
join public.shifts s on s.id = x.shift_id
where s.job_id = 'f5252525-0000-0000-0000-000000000001';
insert into public.timesheet_costs (timesheet_id, start_at, finish_at, break_minutes, minutes_by_type,
  cost, paid_minutes, pay_cents, on_cost_cents, bill_cents, margin_cents, costed_at)
select id, start_at, finish_at, break_minutes, '{}', '{}', 240, 15000, 3000, 22000, 4000,
  now() - interval '1 hour'
from public.timesheets where job_id = 'f5252525-0000-0000-0000-000000000001';

select lives_ok(
  format($$ select public.save_pay_run(%L, null, %L, %L) $$, :'last_monday',
    jsonb_build_array(jsonb_build_object(
      'business_id', 'b5252525-0000-0000-0000-000000000001', 'issued_on', current_date,
      'due_on', current_date + 14, 'subtotal_cents', 22000, 'gst_cents', 2200,
      'total_cents', 24200)),
    (select jsonb_agg(jsonb_build_object(
      'kind', 'hours', 'assignment_id', t.assignment_id, 'timesheet_id', t.id,
      'worker_id', t.worker_id, 'business_id', 'b5252525-0000-0000-0000-000000000001',
      'work_date', (t.start_at at time zone 'Australia/Sydney')::date, 'hours', 4,
      'work_type', 'PGTAP paid costs', 'site_name', 'Depot', 'pay_cents', 15000,
      'bill_cents', 22000, 'description', 'Hours'))
     from public.timesheets t where t.id = '75252525-0000-0000-0000-00000000000a')),
  'A pay run pays the first worker''s Tuesday'
);

-- 53: a costing read before the run and saved after it changes nothing.
insert into public.timesheet_costs (timesheet_id, start_at, finish_at, break_minutes, minutes_by_type,
  cost, paid_minutes, pay_cents, on_cost_cents, bill_cents, margin_cents, costed_at)
select timesheet_id, start_at, finish_at, break_minutes, '{}', '{"shortRest": {"payCents": 11200}}',
  240, 26200, 3000, 22000, 4000, clock_timestamp()
from public.timesheet_costs where timesheet_id = '75252525-0000-0000-0000-00000000000a'
on conflict (timesheet_id) do update set cost = excluded.cost, pay_cents = excluded.pay_cents,
  costed_at = excluded.costed_at;
update public.timesheet_costs set pay_cents = 1
where timesheet_id = '75252525-0000-0000-0000-00000000000a';

select results_eq(
  $$ select pay_cents, cost from public.timesheet_costs
     where timesheet_id = '75252525-0000-0000-0000-00000000000a' $$,
  $$ values (15000, '{}'::jsonb) $$,
  'Paid hours'' costing stays as the run paid it'
);

-- 51: nothing to cost again yet.
select is_empty(
  $$ select * from public.timesheets_to_cost() t
     where t.timesheet_id::text like '75252525-%' $$,
  'Hours costed after their shifts last changed aren''t costed again'
);

-- Sunday is found not worked: Monday's costing read it as worked.
update public.timesheets set status = 'rejected'
where id = '75252525-0000-0000-0000-00000000000c';

select results_eq(
  $$ select t.timesheet_id from public.timesheets_to_cost() t
     where t.timesheet_id::text like '75252525-%' $$,
  $$ values ('75252525-0000-0000-0000-00000000000d'::uuid) $$,
  'Once Sunday is found not worked, the Monday after is costed again, but not a shift 12 days later or a cancelled booking'
);

-- An older costing of Monday, saved late, is out of date.
update public.timesheet_costs set pay_cents = 1, costed_at = now() - interval '90 minutes'
where timesheet_id = '75252525-0000-0000-0000-00000000000d';

select results_eq(
  $$ select pay_cents from public.timesheet_costs
     where timesheet_id = '75252525-0000-0000-0000-00000000000d' $$,
  $$ values (15000) $$,
  'A costing that read the hours before the one saved did is skipped'
);

-- Monday is costed again.
update public.timesheet_costs set pay_cents = 14000, costed_at = clock_timestamp()
where timesheet_id = '75252525-0000-0000-0000-00000000000d';

select results_eq(
  $$ select pay_cents from public.timesheet_costs
     where timesheet_id = '75252525-0000-0000-0000-00000000000d' $$,
  $$ values (14000) $$,
  'A newer costing is saved'
);
select is_empty(
  $$ select * from public.timesheets_to_cost() t
     where t.timesheet_id::text like '75252525-%' $$,
  'and isn''t costed again'
);

-- The first worker's Thursday changes after their paid Tuesday was costed.
update public.timesheets set break_minutes = 30
where id = '75252525-0000-0000-0000-00000000000b';

select results_eq(
  $$ select t.timesheet_id from public.timesheets_to_cost() t
     where t.timesheet_id::text like '75252525-%' $$,
  $$ values ('75252525-0000-0000-0000-00000000000b'::uuid) $$,
  'Paid hours aren''t costed again when another shift of the week changes'
);

-- Thursday is costed again, as the server saves costings.
insert into public.timesheet_costs (timesheet_id, start_at, finish_at, break_minutes, minutes_by_type,
  cost, paid_minutes, pay_cents, on_cost_cents, bill_cents, margin_cents, costed_at)
select id, start_at, finish_at, break_minutes, '{}', '{}', 210, 13125, 2625, 19250, 3500,
  clock_timestamp()
from public.timesheets where id = '75252525-0000-0000-0000-00000000000b'
on conflict (timesheet_id) do update set break_minutes = excluded.break_minutes,
  paid_minutes = excluded.paid_minutes, pay_cents = excluded.pay_cents,
  costed_at = excluded.costed_at;

select is_empty(
  $$ select * from public.timesheets_to_cost() t
     where t.timesheet_id::text like '75252525-%' $$,
  'Unpaid hours'' costing is saved as before'
);

select * from finish();
rollback;
