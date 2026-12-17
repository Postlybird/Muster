-- Fixes from Codex's review (owner, 17/12/2026): booking and closing an
-- account lock the worker first; pay waits for the worker's unsettled shift
-- the day before, whenever it was booked; a call-out's old prices go; the
-- same credit note twice in a few minutes is refused; and a call-out close
-- to its start is flagged.
begin;
create extension if not exists pgtap with schema extensions;

select plan(15);

insert into public.jurisdictions (code, name) values ('NSW', 'New South Wales')
on conflict (code) do nothing;
insert into public.categories (id, code, name) values
  ('e1111111-0000-0000-0000-000000000001', 'pgtap_codex', 'PGTAP codex');
insert into public.rate_cards (id, category_id, base_rate_cents, effective_from) values
  ('e9999999-0000-0000-0000-000000000009', 'e1111111-0000-0000-0000-000000000001', 2884, '2026-01-01');

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'worker.a@pgtap.test', now(), '{}'),
  ('22222222-2222-2222-2222-222222222222', 'worker.b@pgtap.test', now(), '{}'),
  ('33333333-3333-3333-3333-333333333333', 'worker.c@pgtap.test', now(), '{}'),
  ('44444444-4444-4444-4444-444444444444', 'worker.d@pgtap.test', now(), '{}'),
  ('c4444444-4444-4444-4444-444444444444', 'admin@pgtap.test', now(), '{}'),
  ('61111111-1111-1111-1111-111111111111', 'owner@pgtap.test', now(), '{"signup_role": "business_user"}');
update public.profiles set role = 'admin' where id = 'c4444444-4444-4444-4444-444444444444';
select id as worker_a from public.workers where profile_id = '11111111-1111-1111-1111-111111111111' \gset
select id as worker_b from public.workers where profile_id = '22222222-2222-2222-2222-222222222222' \gset
select id as worker_c from public.workers where profile_id = '33333333-3333-3333-3333-333333333333' \gset
select id as worker_d from public.workers where profile_id = '44444444-4444-4444-4444-444444444444' \gset
update public.workers set status = 'active' where id = :'worker_d';

insert into public.businesses (id, abn, legal_name, trading_name, abn_status, abr_checked_at, status,
  account_terms_approved, created_by) values
  ('b1111111-0000-0000-0000-000000000001', '11111111111', 'PGTAP ONE PTY LTD', 'One', 'active', now(),
   'approved', true, '61111111-1111-1111-1111-111111111111');
insert into public.business_users (business_id, profile_id, role, accepted_at) values
  ('b1111111-0000-0000-0000-000000000001', '61111111-1111-1111-1111-111111111111', 'owner', now());
insert into public.sites (id, business_id, name, address_line1, suburb, state, postcode, lat, lng) values
  ('d1111111-0000-0000-0000-000000000001', 'b1111111-0000-0000-0000-000000000001', 'Depot',
   '1 Test St', 'Parramatta', 'NSW', '2150', -33.81, 151.00);
insert into public.jobs (id, business_id, site_id, category_id, status, posted_at, no_known_hazards) values
  ('f1111111-0000-0000-0000-000000000001', 'b1111111-0000-0000-0000-000000000001',
   'd1111111-0000-0000-0000-000000000001', 'e1111111-0000-0000-0000-000000000001', 'posted', now(), true);

-- Booking locks the worker before the shift, so a second booking of them
-- at the same moment waits and then sees the first.
select ok(
  pg_get_functiondef('public.book_worker(uuid, uuid, boolean)'::regprocedure)
    like '%from public.workers w where w.id = p_worker_id for no key update%',
  'Booking a worker locks them first'
);
-- Closing a worker's account locks them first too, so the two can't wait
-- on each other, and a booking can't slip in as it closes.
select ok(
  pg_get_functiondef('public.close_my_account()'::regprocedure)
    ~ 'where w\.profile_id = v_me and w\.archived_at is null\s+for no key update',
  'Closing a worker''s account locks them first'
);

-- Last week. Worker A: T, Tuesday 7 am to 3 pm, booked first, approved; M,
-- Monday 3 pm to 11 pm, booked after it, queried. Worker B: U, Monday 7 am,
-- approved; S, the Sunday before from 2 pm, booked after it, no hours yet.
-- Worker C: W, Thursday 8 am, approved; V, Wednesday midnight to 4 am,
-- booked after it, no hours yet: it couldn't finish later than 8 pm, 12
-- hours before W.
select (date_trunc('week', now() at time zone 'Australia/Sydney')::date - 7) as last_monday \gset
insert into public.shifts (id, job_id, starts_at, ends_at, break_minutes, headcount, status)
select id::uuid, 'f1111111-0000-0000-0000-000000000001',
  (:'last_monday'::date + day + start) at time zone 'Australia/Sydney',
  (:'last_monday'::date + day + finish) at time zone 'Australia/Sydney', 30, 1, 'completed'
from (values
  ('a1111111-0000-0000-0000-00000000000f', 1, time '07:00', time '15:00'),
  ('a1111111-0000-0000-0000-0000000000a0', 0, time '15:00', time '23:00'),
  ('a2222222-0000-0000-0000-00000000000f', 0, time '07:00', time '15:00'),
  ('a2222222-0000-0000-0000-0000000000a0', -1, time '14:00', time '22:00'),
  ('a3333333-0000-0000-0000-00000000000f', 3, time '08:00', time '16:00'),
  ('a3333333-0000-0000-0000-0000000000a0', 2, time '00:00', time '04:00')
) as s (id, day, start, finish);
insert into public.assignments (id, shift_id, worker_id, status, created_at)
select id::uuid, shift_id::uuid, worker_id::uuid, 'confirmed', now() - make_interval(days => ago)
from (values
  ('91111111-0000-0000-0000-00000000000f', 'a1111111-0000-0000-0000-00000000000f', :'worker_a', 30),
  ('91111111-0000-0000-0000-0000000000a0', 'a1111111-0000-0000-0000-0000000000a0', :'worker_a', 20),
  ('92222222-0000-0000-0000-00000000000f', 'a2222222-0000-0000-0000-00000000000f', :'worker_b', 30),
  ('92222222-0000-0000-0000-0000000000a0', 'a2222222-0000-0000-0000-0000000000a0', :'worker_b', 20),
  ('93333333-0000-0000-0000-00000000000f', 'a3333333-0000-0000-0000-00000000000f', :'worker_c', 30),
  ('93333333-0000-0000-0000-0000000000a0', 'a3333333-0000-0000-0000-0000000000a0', :'worker_c', 20)
) as x (id, shift_id, worker_id, ago);
insert into public.timesheets (assignment_id, worker_id, job_id, start_at, finish_at, break_minutes,
  status, approve_by)
select x.id, x.worker_id, 'f1111111-0000-0000-0000-000000000001', s.starts_at, s.ends_at,
  s.break_minutes, v.status::public.timesheet_status, now()
from (values
  ('91111111-0000-0000-0000-00000000000f', 'approved'),
  ('91111111-0000-0000-0000-0000000000a0', 'disputed'),
  ('92222222-0000-0000-0000-00000000000f', 'approved'),
  ('93333333-0000-0000-0000-00000000000f', 'approved')
) as v (id, status)
join public.assignments x on x.id = v.id::uuid
join public.shifts s on s.id = x.shift_id;

select ok(
  public.pay_waits_on_earlier_hours('91111111-0000-0000-0000-00000000000f'),
  'Pay waits for the worker''s queried shift the day before, though it was booked later'
);
select results_eq(
  format($$ select t.assignment_id from public.pay_run_held(%L) h
     join public.timesheets t on t.id = h.timesheet_id
     where t.worker_id = %L $$,
    (:'last_monday'::date + 7)::timestamp at time zone 'Australia/Sydney', :'worker_a'),
  $$ values ('91111111-0000-0000-0000-00000000000f'::uuid) $$,
  'and the run says it''s held'
);
select ok(
  public.pay_waits_on_earlier_hours('92222222-0000-0000-0000-00000000000f'),
  'The shift before can be the week before'
);
select ok(
  not public.pay_waits_on_earlier_hours('93333333-0000-0000-0000-00000000000f'),
  'One that couldn''t have finished within the rest before it doesn''t hold it'
);

insert into public.settings (key, value) values ('rest_between_shifts_hours', '0')
on conflict (key) do update set value = excluded.value;
select ok(
  not public.pay_waits_on_earlier_hours('91111111-0000-0000-0000-00000000000f'),
  'With no rest between shifts, only earlier-booked hours that week hold it'
);
update public.settings set value = '10' where key = 'rest_between_shifts_hours';

update public.timesheets set status = 'approved'
where assignment_id = '91111111-0000-0000-0000-0000000000a0';
select ok(
  not public.pay_waits_on_earlier_hours('91111111-0000-0000-0000-00000000000f'),
  'Once those hours are settled, it''s paid'
);

-- Call-outs. J2: ordinary work in 3 hours, priced, that worker D could
-- take. J3: a call-out posted 5 minutes ago starting in 8 minutes. J4: one
-- posted 5 minutes ago starting in 2 hours.
insert into public.jobs (id, business_id, site_id, category_id, status, posted_at, no_known_hazards,
  fill_mode, type) values
  ('f2222222-0000-0000-0000-000000000002', 'b1111111-0000-0000-0000-000000000001',
   'd1111111-0000-0000-0000-000000000001', 'e1111111-0000-0000-0000-000000000001', 'posted',
   now() - interval '1 day', true, 'pick', 'single'),
  ('f3333333-0000-0000-0000-000000000003', 'b1111111-0000-0000-0000-000000000001',
   'd1111111-0000-0000-0000-000000000001', 'e1111111-0000-0000-0000-000000000001', 'posted',
   now() - interval '5 minutes', true, 'auto', 'urgent'),
  ('f4444444-0000-0000-0000-000000000004', 'b1111111-0000-0000-0000-000000000001',
   'd1111111-0000-0000-0000-000000000001', 'e1111111-0000-0000-0000-000000000001', 'posted',
   now() - interval '5 minutes', true, 'auto', 'urgent');
insert into public.shifts (id, job_id, starts_at, ends_at, headcount) values
  ('a5555555-0000-0000-0000-000000000005', 'f2222222-0000-0000-0000-000000000002',
   now() + interval '3 hours', now() + interval '7 hours', 1),
  ('a6666666-0000-0000-0000-000000000006', 'f3333333-0000-0000-0000-000000000003',
   now() + interval '8 minutes', now() + interval '4 hours', 1),
  ('a7777777-0000-0000-0000-000000000007', 'f4444444-0000-0000-0000-000000000004',
   now() + interval '2 hours', now() + interval '6 hours', 1);
insert into public.shift_pay (shift_id, hourly_cents, estimate_cents, rate_card_id, cost_rules,
  bill_hourly_cents, estimate_bill_cents, estimate_margin_cents)
values ('a5555555-0000-0000-0000-000000000005', 3605, 14420, 'e9999999-0000-0000-0000-000000000009',
  '{"pgtap": true}', 5301, 21204, 6784);
insert into public.shift_matches (shift_id, worker_id, eligible, visible_from)
values ('a5555555-0000-0000-0000-000000000005', :'worker_d', true, now() - interval '1 hour');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "61111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select is(
  public.make_callout('f2222222-0000-0000-0000-000000000002'), 1,
  'Work in 3 hours becomes a call-out'
);
reset role;
select is_empty(
  $$ select 1 from public.shift_pay where shift_id = 'a5555555-0000-0000-0000-000000000005' $$,
  'and its old price goes'
);
select results_eq(
  $$ select public.book_worker('a5555555-0000-0000-0000-000000000005', '$$ || :'worker_d' || $$', false) $$,
  array['not_ready'],
  'so nobody is booked at it before the call-out price is in'
);

select results_eq(
  $$ select job_id from public.flag_unfilled_callouts()
     where job_id in ('f3333333-0000-0000-0000-000000000003', 'f4444444-0000-0000-0000-000000000004') $$,
  $$ values ('f3333333-0000-0000-0000-000000000003'::uuid) $$,
  'A call-out nobody has taken is flagged 10 minutes before it starts, if that''s sooner than the wait'
);

-- Credit notes: $110.00, $10.00 of it GST.
insert into public.pay_runs (id, period_start, period_end, line_count, pay_cents, bill_cents, gst_cents)
values ('cf111111-0000-0000-0000-000000000001', date '2001-01-01', date '2001-01-07', 1, 7000, 10000, 1000);
insert into public.invoices (id, pay_run_id, business_id, number, issued_on, due_on,
  subtotal_cents, gst_cents, total_cents) values
  ('ce111111-0000-0000-0000-000000000001', 'cf111111-0000-0000-0000-000000000001',
   'b1111111-0000-0000-0000-000000000001', 'PGTAP-CX-1', date '2001-01-08', date '2001-01-22',
   10000, 1000, 11000);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "c4444444-4444-4444-4444-444444444444", "role": "authenticated", "aal": "aal2"}', true);
select lives_ok(
  $$ select public.issue_credit_note('ce111111-0000-0000-0000-000000000001', 2200, 'Two hours too many') $$,
  'Our team credits part of an invoice'
);
select throws_ok(
  $$ select public.issue_credit_note('ce111111-0000-0000-0000-000000000001', 2200, ' Two hours too many ') $$,
  '23514', 'That credit note has just been issued',
  'The same credit note again a moment later is a second press, and refused'
);
select lives_ok(
  $$ select public.issue_credit_note('ce111111-0000-0000-0000-000000000001', 2200, 'And the next day''s two') $$,
  'A different credit for the same amount goes through'
);
reset role;

select * from finish();
rollback;
