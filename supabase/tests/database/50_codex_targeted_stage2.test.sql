-- Codex's targeted re-check, Stage 2 (owner, 18/12/2026): the late
-- call-out alert is about the first open shift that was a call-out before
-- it started, and says which.
begin;
create extension if not exists pgtap with schema extensions;

select plan(4);

insert into public.jurisdictions (code, name) values ('NSW', 'New South Wales')
on conflict (code) do nothing;
insert into public.categories (id, code, name) values
  ('e5050505-0000-0000-0000-000000000001', 'pgtap_targeted', 'PGTAP targeted');
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('50611111-1111-1111-1111-111111111111', 'targeted.owner@pgtap.test', now(), '{"signup_role": "business_user"}');
insert into public.businesses (id, abn, legal_name, trading_name, abn_status, abr_checked_at, status,
  account_terms_approved, created_by) values
  ('b5050505-0000-0000-0000-000000000001', '50505050505', 'PGTAP TARGETED PTY LTD', 'Targeted', 'active',
   now(), 'approved', true, '50611111-1111-1111-1111-111111111111');
insert into public.sites (id, business_id, name, address_line1, suburb, state, postcode, lat, lng) values
  ('d5050505-0000-0000-0000-000000000001', 'b5050505-0000-0000-0000-000000000001', 'Depot',
   '1 Test St', 'Parramatta', 'NSW', '2150', -33.81, 151.00);

-- J1: ordinary work made a call-out 4 minutes ago, after today's shift
-- started (6 minutes ago, still open). J2: the same, with a second open
-- shift starting in 5 minutes. J3: a call-out posted 3 minutes ago that
-- started 2 minutes ago, with another shift tomorrow.
insert into public.jobs (id, business_id, site_id, category_id, status, posted_at, callout_started_at,
  no_known_hazards, fill_mode, type) values
  ('f5050505-0000-0000-0000-000000000001', 'b5050505-0000-0000-0000-000000000001',
   'd5050505-0000-0000-0000-000000000001', 'e5050505-0000-0000-0000-000000000001', 'posted',
   now() - interval '1 day', now() - interval '4 minutes', true, 'auto', 'urgent'),
  ('f5050505-0000-0000-0000-000000000002', 'b5050505-0000-0000-0000-000000000001',
   'd5050505-0000-0000-0000-000000000001', 'e5050505-0000-0000-0000-000000000001', 'posted',
   now() - interval '1 day', now() - interval '4 minutes', true, 'auto', 'urgent'),
  ('f5050505-0000-0000-0000-000000000003', 'b5050505-0000-0000-0000-000000000001',
   'd5050505-0000-0000-0000-000000000001', 'e5050505-0000-0000-0000-000000000001', 'posted',
   now() - interval '3 minutes', null, true, 'auto', 'urgent');
insert into public.shifts (id, job_id, starts_at, ends_at, headcount) values
  ('a5050505-0000-0000-0000-000000000001', 'f5050505-0000-0000-0000-000000000001',
   now() - interval '6 minutes', now() + interval '4 hours', 1),
  ('a5050505-0000-0000-0000-000000000002', 'f5050505-0000-0000-0000-000000000002',
   now() - interval '6 minutes', now() + interval '4 hours', 1),
  ('a5050505-0000-0000-0000-000000000003', 'f5050505-0000-0000-0000-000000000002',
   now() + interval '5 minutes', now() + interval '4 hours', 1),
  ('a5050505-0000-0000-0000-000000000004', 'f5050505-0000-0000-0000-000000000003',
   now() - interval '2 minutes', now() + interval '4 hours', 1),
  ('a5050505-0000-0000-0000-000000000005', 'f5050505-0000-0000-0000-000000000003',
   now() + interval '1 day', now() + interval '1 day 4 hours', 1);

create temp table flagged on commit drop as
  select * from public.flag_unfilled_callouts()
  where job_id in ('f5050505-0000-0000-0000-000000000001', 'f5050505-0000-0000-0000-000000000002',
    'f5050505-0000-0000-0000-000000000003');

select is_empty(
  $$ select 1 from flagged where job_id = 'f5050505-0000-0000-0000-000000000001' $$,
  'A shift that started before its work became a call-out isn''t flagged as one'
);
select results_eq(
  $$ select shift_id from flagged where job_id = 'f5050505-0000-0000-0000-000000000002' $$,
  $$ values ('a5050505-0000-0000-0000-000000000003'::uuid) $$,
  'The alert is about the call-out shift, not an earlier one still open'
);
select results_eq(
  $$ select shift_id, waited_minutes from flagged where job_id = 'f5050505-0000-0000-0000-000000000003' $$,
  $$ values ('a5050505-0000-0000-0000-000000000004'::uuid, 3) $$,
  'A call-out that started just after it was posted is the shift flagged'
);
select is(
  (select callout_alerted_at is not null from public.jobs where id = 'f5050505-0000-0000-0000-000000000001'),
  false,
  'and the job keeps its alert for a shift that is a call-out'
);

select * from finish();
rollback;
