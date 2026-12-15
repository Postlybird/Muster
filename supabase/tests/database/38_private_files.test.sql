-- Safety photos and invoice PDFs (brief §4.9): workers upload safety photos
-- to their own folder and read back only their own; admins read them all.
-- A business's owners and managers read its invoices, and nobody signed in
-- can add one (the pay run saves them with the service role).
begin;
create extension if not exists pgtap with schema extensions;

select plan(16);

insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'worker.a@pgtap.test', '{}'),
  ('22222222-2222-2222-2222-222222222222', 'worker.b@pgtap.test', '{}'),
  ('44444444-4444-4444-4444-444444444444', 'admin@pgtap.test', '{}'),
  ('61111111-1111-1111-1111-111111111111', 'owner@pgtap.test', '{"signup_role": "business_user"}'),
  ('62222222-2222-2222-2222-222222222222', 'manager@pgtap.test', '{"signup_role": "business_user"}'),
  ('63333333-3333-3333-3333-333333333333', 'supervisor@pgtap.test', '{"signup_role": "business_user"}'),
  ('65555555-5555-5555-5555-555555555555', 'other.owner@pgtap.test', '{"signup_role": "business_user"}');
update public.profiles set role = 'admin' where id = '44444444-4444-4444-4444-444444444444';

select id as worker_a from public.workers where profile_id = '11111111-1111-1111-1111-111111111111' \gset
select id as worker_b from public.workers where profile_id = '22222222-2222-2222-2222-222222222222' \gset

insert into public.businesses (id, abn, legal_name, abn_status, abr_checked_at, status,
  account_terms_approved, created_by) values
  ('b1111111-0000-0000-0000-000000000001', '11111111111', 'PGTAP ONE PTY LTD', 'active', now(),
   'approved', true, '61111111-1111-1111-1111-111111111111'),
  ('b2222222-0000-0000-0000-000000000002', '22222222222', 'PGTAP TWO PTY LTD', 'active', now(),
   'approved', true, '65555555-5555-5555-5555-555555555555');
insert into public.business_users (business_id, profile_id, role, accepted_at) values
  ('b1111111-0000-0000-0000-000000000001', '61111111-1111-1111-1111-111111111111', 'owner', now()),
  ('b1111111-0000-0000-0000-000000000001', '62222222-2222-2222-2222-222222222222', 'manager', now()),
  ('b1111111-0000-0000-0000-000000000001', '63333333-3333-3333-3333-333333333333', 'supervisor', now()),
  ('b2222222-0000-0000-0000-000000000002', '65555555-5555-5555-5555-555555555555', 'owner', now());

-- Files already saved (storage rows written by the storage service).
insert into storage.objects (bucket_id, name) values
  ('safety-photos', :'worker_a' || '/report-1.jpg'),
  ('safety-photos', :'worker_b' || '/report-1.jpg'),
  ('invoices', 'b1111111-0000-0000-0000-000000000001/INV-1.pdf'),
  ('invoices', 'b2222222-0000-0000-0000-000000000002/INV-2.pdf');

-- ---------------------------------------------------------------------------
-- Safety photos
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);

select lives_ok(
  $$ insert into storage.objects (bucket_id, name)
     values ('safety-photos', public.my_worker_id() || '/report-2.jpg') $$,
  'a worker can upload a safety photo into their own folder'
);

select throws_ok(
  format(
    'insert into storage.objects (bucket_id, name) values (%L, %L)',
    'safety-photos', :'worker_b' || '/report-2.jpg'
  ),
  '42501', null,
  'a worker cannot upload a safety photo into another worker''s folder'
);

select set_eq(
  $$ select name from storage.objects where bucket_id = 'safety-photos' $$,
  array[:'worker_a' || '/report-1.jpg', :'worker_a' || '/report-2.jpg'],
  'a worker reads only their own safety photos'
);

select set_config('request.jwt.claims', '{"sub": "61111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);

select is_empty(
  $$ select name from storage.objects where bucket_id = 'safety-photos' $$,
  'a business owner cannot read safety photos'
);

select throws_ok(
  $$ insert into storage.objects (bucket_id, name)
     values ('safety-photos', 'b1111111-0000-0000-0000-000000000001/report.jpg') $$,
  '42501', null,
  'a business owner cannot upload safety photos'
);

select set_config('request.jwt.claims', '{"sub": "44444444-4444-4444-4444-444444444444", "role": "authenticated", "aal": "aal1"}', true);

select is_empty(
  $$ select name from storage.objects where bucket_id = 'safety-photos' $$,
  'an admin who has not used their authenticator app cannot read safety photos'
);

select set_config('request.jwt.claims', '{"sub": "44444444-4444-4444-4444-444444444444", "role": "authenticated", "aal": "aal2"}', true);

-- (Only this test's folders: the database may hold demo files too.)
select set_eq(
  format(
    'select name from storage.objects where bucket_id = %L and (storage.foldername(name))[1] in (%L, %L)',
    'safety-photos', :'worker_a', :'worker_b'
  ),
  array[
    :'worker_a' || '/report-1.jpg',
    :'worker_a' || '/report-2.jpg',
    :'worker_b' || '/report-1.jpg'
  ],
  'an admin reads every worker''s safety photos'
);

-- ---------------------------------------------------------------------------
-- Invoices
-- ---------------------------------------------------------------------------
select set_eq(
  $$ select name from storage.objects
     where bucket_id = 'invoices'
       and (storage.foldername(name))[1] in (
         'b1111111-0000-0000-0000-000000000001', 'b2222222-0000-0000-0000-000000000002'
       ) $$,
  array[
    'b1111111-0000-0000-0000-000000000001/INV-1.pdf',
    'b2222222-0000-0000-0000-000000000002/INV-2.pdf'
  ],
  'an admin reads every business''s invoices'
);

select throws_ok(
  $$ insert into storage.objects (bucket_id, name)
     values ('invoices', 'b1111111-0000-0000-0000-000000000001/INV-9.pdf') $$,
  '42501', null,
  'an admin cannot add an invoice file (the pay run saves them)'
);

select set_config('request.jwt.claims', '{"sub": "61111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);

select set_eq(
  $$ select name from storage.objects where bucket_id = 'invoices' $$,
  array['b1111111-0000-0000-0000-000000000001/INV-1.pdf'],
  'an owner reads only their own business''s invoices'
);

select throws_ok(
  $$ insert into storage.objects (bucket_id, name)
     values ('invoices', 'b1111111-0000-0000-0000-000000000001/INV-9.pdf') $$,
  '42501', null,
  'an owner cannot add an invoice file'
);

select set_config('request.jwt.claims', '{"sub": "62222222-2222-2222-2222-222222222222", "role": "authenticated"}', true);

select set_eq(
  $$ select name from storage.objects where bucket_id = 'invoices' $$,
  array['b1111111-0000-0000-0000-000000000001/INV-1.pdf'],
  'a manager reads only their own business''s invoices'
);

select set_config('request.jwt.claims', '{"sub": "63333333-3333-3333-3333-333333333333", "role": "authenticated"}', true);

select is_empty(
  $$ select name from storage.objects where bucket_id = 'invoices' $$,
  'a site supervisor cannot read invoices'
);

select set_config('request.jwt.claims', '{"sub": "65555555-5555-5555-5555-555555555555", "role": "authenticated"}', true);

select set_eq(
  $$ select name from storage.objects where bucket_id = 'invoices' $$,
  array['b2222222-0000-0000-0000-000000000002/INV-2.pdf'],
  'another business''s owner reads only theirs'
);

select set_config('request.jwt.claims', '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);

select is_empty(
  $$ select name from storage.objects where bucket_id = 'invoices' $$,
  'a worker cannot read invoices'
);

-- ---------------------------------------------------------------------------
-- Someone not signed in
-- ---------------------------------------------------------------------------
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);

select is_empty(
  $$ select name from storage.objects where bucket_id in ('safety-photos', 'invoices') $$,
  'someone not signed in reads neither'
);

reset role;

select * from finish();
rollback;
