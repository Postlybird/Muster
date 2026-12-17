-- Codex's re-check, Stage 3 (owner, 17/12/2026): the business's emails
-- that weren't saved when the worker applied or accepted are found for the
-- five-minute job, and a worker's shifts say whether their own pay includes
-- the call-out loading.
begin;
create extension if not exists pgtap with schema extensions;

select plan(4);

insert into public.jurisdictions (code, name) values ('NSW', 'New South Wales')
on conflict (code) do nothing;
insert into public.categories (id, code, name) values
  ('e4949494-0000-0000-0000-000000000001', 'pgtap_stage3', 'PGTAP stage 3');
insert into public.rate_cards (id, category_id, base_rate_cents, effective_from) values
  ('e4949494-0000-0000-0000-000000000009', 'e4949494-0000-0000-0000-000000000001', 2884, '2026-01-01');

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('49111111-1111-1111-1111-111111111111', 'stage3.h@pgtap.test', now(), '{}'),
  ('49611111-1111-1111-1111-111111111111', 'stage3.owner@pgtap.test', now(), '{"signup_role": "business_user"}');
select id as worker_h from public.workers where profile_id = '49111111-1111-1111-1111-111111111111' \gset
update public.workers set status = 'active' where id = :'worker_h';

insert into public.businesses (id, abn, legal_name, trading_name, abn_status, abr_checked_at, status,
  account_terms_approved, created_by) values
  ('b4949494-0000-0000-0000-000000000001', '49494949494', 'PGTAP STAGE THREE PTY LTD', 'Stage Three', 'active',
   now(), 'approved', true, '49611111-1111-1111-1111-111111111111');
insert into public.sites (id, business_id, name, address_line1, suburb, state, postcode, lat, lng) values
  ('d4949494-0000-0000-0000-000000000001', 'b4949494-0000-0000-0000-000000000001', 'Yard',
   '2 Test St', 'Parramatta', 'NSW', '2150', -33.81, 151.00);

-- Picked from applicants (c1 to c4): c1 has an application waiting on a
-- shift to come; c2's was withdrawn; c3's shift has passed; c4's email
-- went. First in (a1 to a4): a1 is fully booked with a shift to come; a2
-- still has an open shift; a3's only shift was cancelled; a4's email went.
insert into public.jobs (id, business_id, site_id, category_id, status, posted_at, posted_by,
  no_known_hazards, fill_mode, first_applicant_emailed_at, filled_emailed_at)
select ('f4949494-0000-0000-0000-0000000000' || code)::uuid, 'b4949494-0000-0000-0000-000000000001',
  'd4949494-0000-0000-0000-000000000001', 'e4949494-0000-0000-0000-000000000001', 'posted',
  now() - interval '3 days', '49611111-1111-1111-1111-111111111111', true,
  mode::public.fill_mode, case when told then now() end, case when told then now() end
from (values
  ('c1', 'pick', false), ('c2', 'pick', false), ('c3', 'pick', false), ('c4', 'pick', true),
  ('a1', 'auto', false), ('a2', 'auto', false), ('a3', 'auto', false), ('a4', 'auto', true)
) as j (code, mode, told);
insert into public.shifts (id, job_id, starts_at, ends_at, headcount, status)
select ('a4949494-0000-0000-0000-0000000000' || shift)::uuid,
  ('f4949494-0000-0000-0000-0000000000' || job)::uuid,
  now() + make_interval(days => days), now() + make_interval(days => days, hours => 4), 1,
  status::public.shift_status
from (values
  ('c1', 'c1', 2, 'open'), ('c2', 'c2', 2, 'open'), ('c3', 'c3', -2, 'open'), ('c4', 'c4', 2, 'open'),
  ('a1', 'a1', 2, 'filled'), ('a2', 'a2', 2, 'filled'), ('b2', 'a2', 3, 'open'),
  ('a3', 'a3', 2, 'cancelled'), ('a4', 'a4', 2, 'filled')
) as s (shift, job, days, status);
insert into public.applications (shift_id, worker_id, status)
select ('a4949494-0000-0000-0000-0000000000' || shift)::uuid, :'worker_h',
  status::public.application_status
from (values ('c1', 'applied'), ('c2', 'withdrawn'), ('c3', 'applied'), ('c4', 'applied'))
  as a (shift, status);

select results_eq(
  $$ select job_id, kind from public.job_emails_due()
     where job_id::text like 'f4949494%' order by kind, job_id $$,
  $$ values ('f4949494-0000-0000-0000-0000000000c1'::uuid, 'first_applicant'),
            ('f4949494-0000-0000-0000-0000000000a1'::uuid, 'job_filled') $$,
  'The five-minute job finds a first applicant or a full booking whose email wasn''t saved'
);
select ok(
  not has_function_privilege('authenticated', 'public.job_emails_due()', 'execute'),
  'and only the service role can ask'
);

-- A call-out (e1) made one after the worker was booked on its first shift
-- at the ordinary price, so that booking's terms have no loading, though
-- the shift is priced with it now. They've applied for its second shift,
-- priced with the loading.
insert into public.jobs (id, business_id, site_id, category_id, status, posted_at, posted_by,
  no_known_hazards, fill_mode, type) values
  ('f4949494-0000-0000-0000-0000000000e1', 'b4949494-0000-0000-0000-000000000001',
   'd4949494-0000-0000-0000-000000000001', 'e4949494-0000-0000-0000-000000000001', 'posted',
   now() - interval '1 day', '49611111-1111-1111-1111-111111111111', true, 'pick', 'urgent');
insert into public.shifts (id, job_id, starts_at, ends_at, headcount, status) values
  ('a4949494-0000-0000-0000-0000000000e1', 'f4949494-0000-0000-0000-0000000000e1',
   now() + interval '20 hours', now() + interval '24 hours', 1, 'filled'),
  ('a4949494-0000-0000-0000-0000000000e2', 'f4949494-0000-0000-0000-0000000000e1',
   now() + interval '44 hours', now() + interval '48 hours', 1, 'open');
insert into public.shift_pay (shift_id, hourly_cents, estimate_cents, rate_card_id, cost_rules,
  bill_hourly_cents, estimate_bill_cents, estimate_margin_cents)
select id::uuid, 4326, 17304, 'e4949494-0000-0000-0000-000000000009',
  '{"urgent": {"payPct": 20, "billPct": 20}}', 6361, 25444, 8140
from (values ('a4949494-0000-0000-0000-0000000000e1'), ('a4949494-0000-0000-0000-0000000000e2'))
  as p (id);
insert into public.applications (shift_id, worker_id, status) values
  ('a4949494-0000-0000-0000-0000000000e1', :'worker_h', 'booked'),
  ('a4949494-0000-0000-0000-0000000000e2', :'worker_h', 'applied');
insert into public.assignments (id, shift_id, worker_id, status) values
  ('94949494-0000-0000-0000-0000000000e1', 'a4949494-0000-0000-0000-0000000000e1', :'worker_h',
   'confirmed');
insert into public.assignment_rates (assignment_id, rate_card_id, cost_rules, pay_hourly_cents,
  bill_hourly_cents, estimate_pay_cents, estimate_bill_cents, estimate_margin_cents) values
  ('94949494-0000-0000-0000-0000000000e1', 'e4949494-0000-0000-0000-000000000009',
   '{"urgent": null}', 3605, 5301, 14420, 21204, 6784);

select set_config('request.jwt.claims',
  '{"sub": "49111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select results_eq(
  $$ select shift_id, hourly_cents, callout_loading
     from public.my_shifts('f4949494-0000-0000-0000-0000000000e1') $$,
  $$ values ('a4949494-0000-0000-0000-0000000000e1'::uuid, 3605, false),
            ('a4949494-0000-0000-0000-0000000000e2'::uuid, 4326, true) $$,
  'A worker''s shift says whether its pay includes the call-out loading, from the booking''s terms'
);
select ok(
  has_function_privilege('authenticated', 'public.my_shifts(uuid)', 'execute')
    and not has_function_privilege('anon', 'public.my_shifts(uuid)', 'execute'),
  'and signed-in people can still read their shifts'
);

select * from finish();
rollback;
