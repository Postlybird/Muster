-- Catch-up pay runs (Audit 05; owner, 16/12/2026): once a week has been
-- run, what becomes payable from it (held hours settled, hours approved
-- late) is saved as a catch-up for the same week, with its own invoice,
-- straight away rather than with the next week's run. A week has one
-- weekly run, then catch-ups until a later week is run, and nothing is
-- paid twice.
begin;
create extension if not exists pgtap with schema extensions;

select plan(16);

-- Start with no runs, whatever the demo data holds (undone at the end).
delete from public.pay_run_lines;
delete from public.invoices;
delete from public.pay_runs;

insert into public.jurisdictions (code, name) values ('NSW', 'New South Wales')
on conflict (code) do nothing;
insert into public.categories (id, code, name) values
  ('e4611111-0000-0000-0000-000000000001', 'pgtap_catch_up_cleaner', 'PGTAP cleaner');

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('14611111-1111-1111-1111-111111111111', 'worker.a@catch-up.pgtap.test', now(), '{}'),
  ('24622222-2222-2222-2222-222222222222', 'worker.b@catch-up.pgtap.test', now(), '{}'),
  ('64611111-1111-1111-1111-111111111111', 'owner@catch-up.pgtap.test', now(), '{"signup_role": "business_user"}');
select id as worker_a from public.workers where profile_id = '14611111-1111-1111-1111-111111111111' \gset
select id as worker_b from public.workers where profile_id = '24622222-2222-2222-2222-222222222222' \gset

insert into public.businesses (id, abn, legal_name, abn_status, abr_checked_at, status,
  account_terms_approved, created_by) values
  ('b4611111-0000-0000-0000-000000000001', '46111111111', 'PGTAP CATCH-UP PTY LTD', 'active', now(),
   'approved', true, '64611111-1111-1111-1111-111111111111');
insert into public.business_users (business_id, profile_id, role, accepted_at) values
  ('b4611111-0000-0000-0000-000000000001', '64611111-1111-1111-1111-111111111111', 'owner', now());
insert into public.sites (id, business_id, name, address_line1, suburb, state, postcode, lat, lng) values
  ('d4611111-0000-0000-0000-000000000001', 'b4611111-0000-0000-0000-000000000001', 'Depot',
   '1 Test St', 'Parramatta', 'NSW', '2150', -33.81, 151.00);
insert into public.jobs (id, business_id, site_id, category_id, status, posted_at, no_known_hazards) values
  ('f4611111-0000-0000-0000-000000000001', 'b4611111-0000-0000-0000-000000000001',
   'd4611111-0000-0000-0000-000000000001', 'e4611111-0000-0000-0000-000000000001', 'completed', now(), true);

-- Last week (Monday to Sunday in Sydney), and the week before.
select (date_trunc('week', now() at time zone 'Australia/Sydney')::date - 7) as last_monday \gset
select (:'last_monday'::date - 7) as earlier_monday \gset

-- E1: worker A, the week before (approved). Last week: L1, worker A on
-- Tuesday (approved); L2, worker B on Wednesday (waiting for the
-- business); L3, worker A on Friday (waiting); L4, worker B on Thursday,
-- approved but held, as B's earlier Wednesday hours decide its overtime.
insert into public.shifts (id, job_id, starts_at, ends_at, headcount, status)
select s.id, 'f4611111-0000-0000-0000-000000000001',
  (s.day + time '09:00') at time zone 'Australia/Sydney',
  (s.day + time '13:00') at time zone 'Australia/Sydney', 1, 'completed'
from (values
  ('a4600000-0000-0000-0000-000000000000'::uuid, :'earlier_monday'::date + 2),
  ('a4611111-0000-0000-0000-000000000001', :'last_monday'::date + 1),
  ('a4622222-0000-0000-0000-000000000002', :'last_monday'::date + 2),
  ('a4633333-0000-0000-0000-000000000003', :'last_monday'::date + 4),
  ('a4644444-0000-0000-0000-000000000004', :'last_monday'::date + 3)
) as s (id, day);
insert into public.assignments (id, shift_id, worker_id, status) values
  ('94600000-0000-0000-0000-000000000000', 'a4600000-0000-0000-0000-000000000000', :'worker_a', 'confirmed'),
  ('94611111-0000-0000-0000-000000000001', 'a4611111-0000-0000-0000-000000000001', :'worker_a', 'confirmed'),
  ('94622222-0000-0000-0000-000000000002', 'a4622222-0000-0000-0000-000000000002', :'worker_b', 'confirmed'),
  ('94633333-0000-0000-0000-000000000003', 'a4633333-0000-0000-0000-000000000003', :'worker_a', 'confirmed'),
  ('94644444-0000-0000-0000-000000000004', 'a4644444-0000-0000-0000-000000000004', :'worker_b', 'confirmed');
insert into public.timesheets (id, assignment_id, worker_id, job_id, start_at, finish_at, status, approve_by)
select t.id, t.assignment_id, t.worker_id, 'f4611111-0000-0000-0000-000000000001', s.starts_at,
  s.ends_at, t.status, now()
from (values
  ('74600000-0000-0000-0000-000000000000'::uuid, '94600000-0000-0000-0000-000000000000'::uuid, :'worker_a'::uuid, 'approved'::public.timesheet_status, 'a4600000-0000-0000-0000-000000000000'::uuid),
  ('74611111-0000-0000-0000-000000000001', '94611111-0000-0000-0000-000000000001', :'worker_a', 'approved', 'a4611111-0000-0000-0000-000000000001'),
  ('74622222-0000-0000-0000-000000000002', '94622222-0000-0000-0000-000000000002', :'worker_b', 'submitted', 'a4622222-0000-0000-0000-000000000002'),
  ('74633333-0000-0000-0000-000000000003', '94633333-0000-0000-0000-000000000003', :'worker_a', 'submitted', 'a4633333-0000-0000-0000-000000000003'),
  ('74644444-0000-0000-0000-000000000004', '94644444-0000-0000-0000-000000000004', :'worker_b', 'approved', 'a4644444-0000-0000-0000-000000000004')
) as t (id, assignment_id, worker_id, status, shift_id)
join public.shifts s on s.id = t.shift_id;
insert into public.timesheet_costs (timesheet_id, start_at, finish_at, break_minutes, minutes_by_type,
  cost, paid_minutes, pay_cents, on_cost_cents, bill_cents, margin_cents)
select id, start_at, finish_at, break_minutes, '{}', '{}', 240, 15000, 3000, 22000, 4000
from public.timesheets where job_id = 'f4611111-0000-0000-0000-000000000001';

-- A run's lines and its one invoice, as the server sends them.
create function pg_temp.hours(p_sheets uuid[]) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object(
    'kind', 'hours', 'assignment_id', t.assignment_id, 'timesheet_id', t.id,
    'worker_id', t.worker_id, 'business_id', 'b4611111-0000-0000-0000-000000000001',
    'work_date', (t.start_at at time zone 'Australia/Sydney')::date, 'hours', 4,
    'work_type', 'PGTAP cleaner', 'site_name', 'Depot', 'pay_cents', 15000,
    'bill_cents', 22000, 'description', 'Hours'))
  from public.timesheets t where t.id = any (p_sheets);
$$;
create function pg_temp.invoice(p_lines integer) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object(
    'business_id', 'b4611111-0000-0000-0000-000000000001', 'issued_on', current_date,
    'due_on', current_date + 14, 'subtotal_cents', 22000 * p_lines,
    'gst_cents', 2200 * p_lines, 'total_cents', 24200 * p_lines));
$$;
create function pg_temp.save(p_week date, p_sheets uuid[], p_catch_up boolean)
returns uuid language sql as $$
  select public.save_pay_run(p_week, null, pg_temp.invoice(cardinality(p_sheets)),
    pg_temp.hours(p_sheets), p_catch_up);
$$;

select throws_ok(
  format($$ select pg_temp.save(%L, array['74600000-0000-0000-0000-000000000000'::uuid], true) $$,
    :'earlier_monday'),
  '23514', 'That week hasn''t been run yet', 'a catch-up follows the week''s own run'
);
-- The site version before catch-ups calls it without `p_catch_up`.
select lives_ok(
  format($$ select public.save_pay_run(%L, null, %L, %L) $$, :'earlier_monday',
    pg_temp.invoice(1), pg_temp.hours(array['74600000-0000-0000-0000-000000000000'::uuid])),
  'a week is run as before'
);
select results_eq(
  format($$ select catch_up from public.pay_runs where period_start = %L $$, :'earlier_monday'),
  $$ values (false) $$,
  'as its weekly run'
);
select lives_ok(
  format($$ select pg_temp.save(%L, array['74611111-0000-0000-0000-000000000001'::uuid], false) $$,
    :'last_monday'),
  'then last week'
);
select throws_ok(
  format($$ select pg_temp.save(%L, array['74611111-0000-0000-0000-000000000001'::uuid], false) $$,
    :'last_monday'),
  '23505', 'That week has already been run', 'which is run once'
);
select throws_ok(
  format($$ select pg_temp.save(%L, array['74600000-0000-0000-0000-000000000000'::uuid], true) $$,
    :'earlier_monday'),
  '23514', 'A later week has been run, which pays these',
  'and a week''s catch-ups stop once a later week is run'
);
select is_empty(
  format($$ select * from public.pay_run_candidates(%L)
     where assignment_id in ('94622222-0000-0000-0000-000000000002', '94644444-0000-0000-0000-000000000004') $$,
    (:'last_monday'::date + 7)::timestamp at time zone 'Australia/Sydney'),
  'B''s Thursday hours are held while the Wednesday''s wait'
);

-- The business approves B's Wednesday after the run, so both can be paid.
update public.timesheets set status = 'approved', approved_at = now()
where id = '74622222-0000-0000-0000-000000000002';
select results_eq(
  format($$ select assignment_id from public.pay_run_candidates(%L)
     where assignment_id in ('94622222-0000-0000-0000-000000000002', '94644444-0000-0000-0000-000000000004')
     order by assignment_id $$,
    (:'last_monday'::date + 7)::timestamp at time zone 'Australia/Sydney'),
  $$ values ('94622222-0000-0000-0000-000000000002'::uuid), ('94644444-0000-0000-0000-000000000004'::uuid) $$,
  'once it''s approved, both can be paid'
);
select throws_ok(
  format($$ select pg_temp.save(%L, array['74611111-0000-0000-0000-000000000001'::uuid], true) $$,
    :'last_monday'),
  '23514', 'Some hours changed while the run was being worked out. Try again',
  'a catch-up can''t pay what the week''s run paid'
);
select lives_ok(
  format($$ select pg_temp.save(%L, array['74622222-0000-0000-0000-000000000002'::uuid,
    '74644444-0000-0000-0000-000000000004'::uuid], true) $$, :'last_monday'),
  'a catch-up pays them straight away'
);
select results_eq(
  format($$ select catch_up, line_count from public.pay_runs where period_start = %L
     order by catch_up $$, :'last_monday'),
  $$ values (false, 1), (true, 2) $$,
  'as a run of its own for the same week'
);
select results_eq(
  format($$ select count(distinct i.number)::integer, sum(i.total_cents)::integer
     from public.invoices i join public.pay_runs r on r.id = i.pay_run_id
     where r.period_start = %L and r.catch_up $$, :'last_monday'),
  $$ values (1, 48400) $$,
  'with its own numbered invoice'
);

-- A's Friday is approved later still: another catch-up for the week.
update public.timesheets set status = 'approved', approved_at = now()
where id = '74633333-0000-0000-0000-000000000003';
select lives_ok(
  format($$ select pg_temp.save(%L, array['74633333-0000-0000-0000-000000000003'::uuid], true) $$,
    :'last_monday'),
  'a week can have more than one catch-up'
);
select is_empty(
  format($$ select * from public.pay_run_candidates(%L)
     where assignment_id in ('94611111-0000-0000-0000-000000000001', '94622222-0000-0000-0000-000000000002',
       '94633333-0000-0000-0000-000000000003', '94644444-0000-0000-0000-000000000004') $$,
    (:'last_monday'::date + 7)::timestamp at time zone 'Australia/Sydney'),
  'and what''s paid isn''t owed again'
);
select throws_ok(
  format($$ insert into public.pay_runs (period_start, period_end, line_count, pay_cents, bill_cents, gst_cents)
     values (%L, %L, 0, 0, 0, 0) $$, :'last_monday', :'last_monday'::date + 6),
  '23505', null, 'a week never has two weekly runs'
);
select throws_ok(
  format($$ select pg_temp.save(%L, array['74633333-0000-0000-0000-000000000003'::uuid], true) $$,
    :'last_monday'),
  '23514', 'Some hours changed while the run was being worked out. Try again',
  'and nothing is paid twice'
);

select finish();
rollback;
