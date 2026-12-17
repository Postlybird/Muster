-- Fixes from Codex's re-check (owner, 17/12/2026): a booking holds the
-- shift's price and is never saved without its terms; a price from before
-- the work became a call-out isn't used; pay waits for an earlier shift
-- that could have finished within the rest; and a call-out posted just
-- before it starts is flagged at the next check.
begin;
create extension if not exists pgtap with schema extensions;

select plan(10);

insert into public.jurisdictions (code, name) values ('NSW', 'New South Wales')
on conflict (code) do nothing;
insert into public.categories (id, code, name) values
  ('e4848484-0000-0000-0000-000000000001', 'pgtap_recheck', 'PGTAP re-check');
insert into public.rate_cards (id, category_id, base_rate_cents, effective_from) values
  ('e4848484-0000-0000-0000-000000000009', 'e4848484-0000-0000-0000-000000000001', 2884, '2026-01-01');

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('48111111-1111-1111-1111-111111111111', 'recheck.e@pgtap.test', now(), '{}'),
  ('48222222-2222-2222-2222-222222222222', 'recheck.f@pgtap.test', now(), '{}'),
  ('48333333-3333-3333-3333-333333333333', 'recheck.g@pgtap.test', now(), '{}'),
  ('48611111-1111-1111-1111-111111111111', 'recheck.owner@pgtap.test', now(), '{"signup_role": "business_user"}');
select id as worker_e from public.workers where profile_id = '48111111-1111-1111-1111-111111111111' \gset
select id as worker_f from public.workers where profile_id = '48222222-2222-2222-2222-222222222222' \gset
select id as worker_g from public.workers where profile_id = '48333333-3333-3333-3333-333333333333' \gset
update public.workers set status = 'active' where id = :'worker_e';

insert into public.businesses (id, abn, legal_name, trading_name, abn_status, abr_checked_at, status,
  account_terms_approved, created_by) values
  ('b4848484-0000-0000-0000-000000000001', '48484848484', 'PGTAP RECHECK PTY LTD', 'Recheck', 'active',
   now(), 'approved', true, '48611111-1111-1111-1111-111111111111');
insert into public.sites (id, business_id, name, address_line1, suburb, state, postcode, lat, lng) values
  ('d4848484-0000-0000-0000-000000000001', 'b4848484-0000-0000-0000-000000000001', 'Depot',
   '1 Test St', 'Parramatta', 'NSW', '2150', -33.81, 151.00);

-- J1: ordinary work in 60 hours. J2: a call-out with a shift in 3 hours
-- priced before it became one (no loading) and one in 30 hours priced
-- since. J3: ordinary work in 3 days with a call-out price.
insert into public.jobs (id, business_id, site_id, category_id, status, posted_at, no_known_hazards,
  fill_mode, type) values
  ('f4848484-0000-0000-0000-000000000001', 'b4848484-0000-0000-0000-000000000001',
   'd4848484-0000-0000-0000-000000000001', 'e4848484-0000-0000-0000-000000000001', 'posted',
   now() - interval '1 day', true, 'pick', 'single'),
  ('f4848484-0000-0000-0000-000000000002', 'b4848484-0000-0000-0000-000000000001',
   'd4848484-0000-0000-0000-000000000001', 'e4848484-0000-0000-0000-000000000001', 'posted',
   now() - interval '1 day', true, 'auto', 'urgent'),
  ('f4848484-0000-0000-0000-000000000003', 'b4848484-0000-0000-0000-000000000001',
   'd4848484-0000-0000-0000-000000000001', 'e4848484-0000-0000-0000-000000000001', 'posted',
   now() - interval '1 day', true, 'pick', 'single');
insert into public.shifts (id, job_id, starts_at, ends_at, headcount) values
  ('a4848484-0000-0000-0000-000000000001', 'f4848484-0000-0000-0000-000000000001',
   now() + interval '60 hours', now() + interval '64 hours', 1),
  ('a4848484-0000-0000-0000-000000000002', 'f4848484-0000-0000-0000-000000000002',
   now() + interval '3 hours', now() + interval '7 hours', 1),
  ('a4848484-0000-0000-0000-000000000003', 'f4848484-0000-0000-0000-000000000002',
   now() + interval '30 hours', now() + interval '34 hours', 1),
  ('a4848484-0000-0000-0000-000000000004', 'f4848484-0000-0000-0000-000000000003',
   now() + interval '3 days', now() + interval '3 days 4 hours', 1);
insert into public.shift_pay (shift_id, hourly_cents, estimate_cents, rate_card_id, cost_rules,
  bill_hourly_cents, estimate_bill_cents, estimate_margin_cents)
select id::uuid, 3605, 14420, 'e4848484-0000-0000-0000-000000000009', rules::jsonb, 5301, 21204, 6784
from (values
  ('a4848484-0000-0000-0000-000000000001', '{"urgent": null}'),
  ('a4848484-0000-0000-0000-000000000002', '{"urgent": null}'),
  ('a4848484-0000-0000-0000-000000000003', '{"urgent": {"payPct": 20, "billPct": 20}}'),
  ('a4848484-0000-0000-0000-000000000004', '{"urgent": {"payPct": 20, "billPct": 20}}')
) as p (id, rules);
insert into public.shift_matches (shift_id, worker_id, eligible, visible_from)
select s.id, :'worker_e', true, now() - interval '1 hour'
from public.shifts s where s.id::text like 'a4848484%';

-- The price is held while the booking is made, so turning the work into a
-- call-out, or pricing it again, waits for it.
select ok(
  pg_get_functiondef('public.book_worker(uuid, uuid, boolean)'::regprocedure)
    ~ 'from public\.shift_pay p\s+where p\.shift_id = p_shift_id\s+for share',
  'Booking holds the shift''s price while it books'
);

-- If the price went anyway between the check and the copy, the booking
-- isn't saved without its terms. A trigger takes the price away at that
-- moment, as a call-out made then would have.
create function public.pgtap_price_goes() returns trigger
language plpgsql as $$
begin
  delete from public.shift_pay where shift_id = new.shift_id;
  return new;
end;
$$;
create trigger pgtap_price_goes before insert on public.assignments
  for each row execute function public.pgtap_price_goes();
select throws_ok(
  $$ select public.book_worker('a4848484-0000-0000-0000-000000000001', '$$ || :'worker_e' || $$', false) $$,
  'P0001', 'Couldn''t save this booking''s pay. Try again in a minute',
  'A booking whose price went before its terms were copied is refused'
);
select is_empty(
  $$ select 1 from public.assignments where shift_id = 'a4848484-0000-0000-0000-000000000001' $$,
  'and nothing is booked'
);
drop trigger pgtap_price_goes on public.assignments;
drop function public.pgtap_price_goes();

select results_eq(
  $$ select public.book_worker('a4848484-0000-0000-0000-000000000002', '$$ || :'worker_e' || $$', false) $$,
  array['not_ready'],
  'A call-out''s shift still priced without the loading can''t be booked at that price'
);
select results_eq(
  $$ select public.book_worker('a4848484-0000-0000-0000-000000000003', '$$ || :'worker_e' || $$', false) $$,
  array['booked'],
  'One priced with the loading can'
);
select results_eq(
  $$ select count(*)::integer from public.assignment_rates r
     join public.assignments x on x.id = r.assignment_id
     where x.shift_id = 'a4848484-0000-0000-0000-000000000003'
       and r.cost_rules -> 'urgent' ->> 'payPct' = '20' $$,
  array[1],
  'with its terms, the loading included'
);
select results_eq(
  $$ select public.book_worker('a4848484-0000-0000-0000-000000000004', '$$ || :'worker_e' || $$', false) $$,
  array['not_ready'],
  'Ordinary work with a call-out price can''t be booked at it either'
);

-- Last week. Worker F: T, Tuesday 7 am to 11 am, booked first, approved;
-- M, Monday 7 am to 7 pm, booked after it, queried: started exactly 24
-- hours before T, and could have finished as late as 11 pm on Monday.
-- Worker G: L, Monday 1 pm, approved, booked first; K, Sunday 7 am to 11 am,
-- booked after it, no hours yet: it couldn't finish later than 3 am, 10
-- hours before L.
select (date_trunc('week', now() at time zone 'Australia/Sydney')::date - 7) as last_monday \gset
insert into public.jobs (id, business_id, site_id, category_id, status, posted_at, no_known_hazards) values
  ('f4848484-0000-0000-0000-000000000004', 'b4848484-0000-0000-0000-000000000001',
   'd4848484-0000-0000-0000-000000000001', 'e4848484-0000-0000-0000-000000000001', 'posted',
   now() - interval '40 days', true);
insert into public.shifts (id, job_id, starts_at, ends_at, break_minutes, headcount, status)
select id::uuid, 'f4848484-0000-0000-0000-000000000004',
  (:'last_monday'::date + day + start) at time zone 'Australia/Sydney',
  (:'last_monday'::date + day + finish) at time zone 'Australia/Sydney', 0, 1, 'completed'
from (values
  ('a4848484-0000-0000-0000-00000000000f', 1, time '07:00', time '11:00'),
  ('a4848484-0000-0000-0000-0000000000a0', 0, time '07:00', time '19:00'),
  ('a4848484-0000-0000-0000-0000000000bf', 0, time '13:00', time '17:00'),
  ('a4848484-0000-0000-0000-0000000000b0', -1, time '07:00', time '11:00')
) as s (id, day, start, finish);
insert into public.assignments (id, shift_id, worker_id, status, created_at)
select id::uuid, shift_id::uuid, worker_id::uuid, 'confirmed', now() - make_interval(days => ago)
from (values
  ('94848484-0000-0000-0000-00000000000f', 'a4848484-0000-0000-0000-00000000000f', :'worker_f', 30),
  ('94848484-0000-0000-0000-0000000000a0', 'a4848484-0000-0000-0000-0000000000a0', :'worker_f', 20),
  ('94848484-0000-0000-0000-0000000000bf', 'a4848484-0000-0000-0000-0000000000bf', :'worker_g', 30),
  ('94848484-0000-0000-0000-0000000000b0', 'a4848484-0000-0000-0000-0000000000b0', :'worker_g', 20)
) as x (id, shift_id, worker_id, ago);
insert into public.timesheets (assignment_id, worker_id, job_id, start_at, finish_at, break_minutes,
  status, approve_by)
select x.id, x.worker_id, 'f4848484-0000-0000-0000-000000000004', s.starts_at, s.ends_at,
  s.break_minutes, v.status::public.timesheet_status, now()
from (values
  ('94848484-0000-0000-0000-00000000000f', 'approved'),
  ('94848484-0000-0000-0000-0000000000a0', 'disputed'),
  ('94848484-0000-0000-0000-0000000000bf', 'approved')
) as v (id, status)
join public.assignments x on x.id = v.id::uuid
join public.shifts s on s.id = x.shift_id;

select ok(
  public.pay_waits_on_earlier_hours('94848484-0000-0000-0000-00000000000f'),
  'Pay waits for a queried shift that started a day before but could have run late'
);
select ok(
  not public.pay_waits_on_earlier_hours('94848484-0000-0000-0000-0000000000bf'),
  'but not for one that couldn''t have finished within the rest before it'
);

-- Call-outs. J5: posted 3 minutes ago, started 2 minutes ago, after the
-- last check before its start. J6: posted 25 minutes ago, started 20
-- minutes ago: long past being useful to flag.
insert into public.jobs (id, business_id, site_id, category_id, status, posted_at, no_known_hazards,
  fill_mode, type) values
  ('f4848484-0000-0000-0000-000000000005', 'b4848484-0000-0000-0000-000000000001',
   'd4848484-0000-0000-0000-000000000001', 'e4848484-0000-0000-0000-000000000001', 'posted',
   now() - interval '3 minutes', true, 'auto', 'urgent'),
  ('f4848484-0000-0000-0000-000000000006', 'b4848484-0000-0000-0000-000000000001',
   'd4848484-0000-0000-0000-000000000001', 'e4848484-0000-0000-0000-000000000001', 'posted',
   now() - interval '25 minutes', true, 'auto', 'urgent');
insert into public.shifts (id, job_id, starts_at, ends_at, headcount) values
  ('a4848484-0000-0000-0000-000000000005', 'f4848484-0000-0000-0000-000000000005',
   now() - interval '2 minutes', now() + interval '4 hours', 1),
  ('a4848484-0000-0000-0000-000000000006', 'f4848484-0000-0000-0000-000000000006',
   now() - interval '20 minutes', now() + interval '4 hours', 1);
select results_eq(
  $$ select job_id from public.flag_unfilled_callouts()
     where job_id in ('f4848484-0000-0000-0000-000000000005', 'f4848484-0000-0000-0000-000000000006') $$,
  $$ values ('f4848484-0000-0000-0000-000000000005'::uuid) $$,
  'A call-out posted just before it starts is flagged at the next check'
);

select * from finish();
rollback;
