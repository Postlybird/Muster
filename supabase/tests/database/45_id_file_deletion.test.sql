-- ID files really go (Audit 05): which are due (checked, never saved, an
-- unfinished sign-up's after 90 days, a closed account's), which stay
-- (waiting for a check, or just uploaded), what our team sees still
-- waiting, and how the records follow once the files are gone.
begin;
create extension if not exists pgtap with schema extensions;

select plan(23);

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('45000000-0000-0000-0000-00000000000a', 'checked@pgtap.test', now(), '{}'),
  ('45000000-0000-0000-0000-00000000000b', 'unfinished@pgtap.test', now(), '{}'),
  ('45000000-0000-0000-0000-00000000000c', 'closed@pgtap.test', now(), '{}'),
  ('45444444-4444-4444-4444-444444444444', 'admin@pgtap.test', now(), '{}');
update public.profiles set role = 'admin' where id = '45444444-4444-4444-4444-444444444444';

select id as checked from public.workers where profile_id = '45000000-0000-0000-0000-00000000000a' \gset
select id as unfinished from public.workers where profile_id = '45000000-0000-0000-0000-00000000000b' \gset
select id as closed from public.workers where profile_id = '45000000-0000-0000-0000-00000000000c' \gset

-- Files already waiting before this test (the demo data, locally).
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "45444444-4444-4444-4444-444444444444", "role": "authenticated", "aal": "aal2"}', true);
select files as waiting_before from public.admin_id_files_waiting() \gset
reset role;

insert into public.credential_types (id, code, name, kind)
values ('45cc0000-0000-0000-0000-000000000001', 'pgtap_police', 'pgTAP police check', 'police_check');

-- Sent for checking: ID checked but its images not yet deleted, a replaced
-- ID image, citizenship evidence never saved (one 2 days old, one new), a
-- checked police certificate still there and a renewal waiting for its
-- check.
update public.workers set status = 'pending', submitted_at = now(), photo_path = :'checked' || '/photo-1.png'
where id = :'checked';
insert into public.identity_checks (worker_id, document_type, document_path, selfie_path, status, reviewed_at)
values (:'checked', 'passport', :'checked' || '/id-document-1.png', :'checked' || '/selfie-1.png', 'verified', now());
insert into public.worker_credentials (worker_id, credential_type_id, document_path, status, verified_at)
values
  (:'checked', '45cc0000-0000-0000-0000-000000000001', :'checked' || '/ticket-old.png', 'verified', now()),
  (:'checked', '45cc0000-0000-0000-0000-000000000001', :'checked' || '/ticket-new.png', 'pending', null);
insert into storage.objects (bucket_id, name, created_at) values
  ('identity', :'checked' || '/id-document-1.png', now() - interval '3 days'),
  ('identity', :'checked' || '/selfie-1.png', now() - interval '3 days'),
  ('identity', :'checked' || '/id-document-old.png', now() - interval '2 hours'),
  ('identity', :'checked' || '/citizenship-stale.png', now() - interval '2 days'),
  ('identity', :'checked' || '/citizenship-new.png', now()),
  ('identity', :'checked' || '/ticket-old.png', now() - interval '5 days'),
  ('identity', :'checked' || '/ticket-new.png', now()),
  ('worker-photos', :'checked' || '/photo-1.png', now() - interval '3 days');

-- Still signing up: ID and a police certificate uploaded 91 days ago, and
-- citizenship evidence 10 days ago.
update public.workers set onboarding_steps = '{identity,right-to-work,tickets}' where id = :'unfinished';
insert into public.identity_checks (worker_id, document_type, document_path, selfie_path)
values (:'unfinished', 'driver_licence', :'unfinished' || '/id-document-1.png', :'unfinished' || '/selfie-1.png');
insert into public.work_rights (worker_id, basis, citizenship_evidence, evidence_path)
values (:'unfinished', 'citizen', 'australian_passport', :'unfinished' || '/citizenship-1.png');
insert into public.worker_credentials (worker_id, credential_type_id, document_path)
values (:'unfinished', '45cc0000-0000-0000-0000-000000000001', :'unfinished' || '/ticket-1.png');
insert into storage.objects (bucket_id, name, created_at) values
  ('identity', :'unfinished' || '/id-document-1.png', now() - interval '91 days'),
  ('identity', :'unfinished' || '/selfie-1.png', now() - interval '91 days'),
  ('identity', :'unfinished' || '/citizenship-1.png', now() - interval '10 days'),
  ('identity', :'unfinished' || '/ticket-1.png', now() - interval '91 days');

-- Closed two hours ago, with an ID image waiting for a check and a photo.
update public.profiles set closed_at = now() - interval '2 hours', archived_at = now() - interval '2 hours'
where id = '45000000-0000-0000-0000-00000000000c';
update public.workers set status = 'offboarded', archived_at = now() - interval '2 hours' where id = :'closed';
insert into public.identity_checks (worker_id, document_type, document_path)
values (:'closed', 'passport', :'closed' || '/id-document-1.png');
insert into storage.objects (bucket_id, name, created_at) values
  ('identity', :'closed' || '/id-document-1.png', now() - interval '10 days'),
  ('worker-photos', :'closed' || '/photo-1.png', now() - interval '10 days');

create temporary table mine as
select :'checked'::text as folder union all select :'unfinished' union all select :'closed';
grant select on mine to service_role, authenticated;

set local role service_role;

select lives_ok(
  $$ select * from public.id_files_to_delete() $$,
  'the service role reads the list'
);

select bag_eq(
  $$ select bucket, path from public.id_files_to_delete()
     where split_part(path, '/', 1) in (select folder from mine) $$,
  format($$ values
    ('identity', %1$L || '/id-document-1.png'), ('identity', %1$L || '/selfie-1.png'),
    ('identity', %1$L || '/citizenship-stale.png'), ('identity', %1$L || '/ticket-old.png'),
    ('identity', %2$L || '/id-document-1.png'), ('identity', %2$L || '/selfie-1.png'),
    ('identity', %2$L || '/ticket-1.png'),
    ('identity', %3$L || '/id-document-1.png'), ('worker-photos', %3$L || '/photo-1.png') $$,
    :'checked', :'unfinished', :'closed'),
  'due: checked ID and certificates, files never saved after a day, an unfinished sign-up''s after 90 days, and a closed account''s'
);

select ok(
  not exists (select 1 from public.id_files_to_delete() where path = :'checked' || '/ticket-new.png'),
  'a police certificate waiting for its check stays'
);
select ok(
  not exists (select 1 from public.id_files_to_delete() where path = :'checked' || '/citizenship-new.png'),
  'a file just uploaded stays while its form may be open'
);
select ok(
  not exists (select 1 from public.id_files_to_delete() where path = :'checked' || '/photo-1.png'),
  'a worker''s photo stays while their account is open'
);
select ok(
  not exists (select 1 from public.id_files_to_delete() where path = :'unfinished' || '/citizenship-1.png'),
  'an unfinished sign-up''s document stays for 90 days'
);
select ok(
  not exists (select 1 from public.id_files_to_delete() where path = :'checked' || '/id-document-old.png'),
  'a replaced image waits a day on its own'
);
select ok(
  exists (
    select 1 from public.id_files_to_delete(:'checked', '{id-document,selfie}')
    where path = :'checked' || '/id-document-old.png'
  ),
  'once its kind is checked, a replaced image goes at once'
);
select ok(
  not exists (
    select 1 from public.id_files_to_delete(:'checked', '{ticket}')
    where path = :'checked' || '/ticket-new.png'
  ),
  'checking one police certificate leaves the one still waiting'
);
select is(
  (select count(*)::integer from public.id_files_to_delete(:'unfinished')),
  3,
  'the list can be for one worker'
);

-- Only the service role reads the list or records deletions; only our
-- team sees what's waiting.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "45000000-0000-0000-0000-00000000000a", "role": "authenticated", "aal": "aal1"}', true);
select throws_ok(
  $$ select * from public.id_files_to_delete() $$,
  '42501', null,
  'signed-in people can''t read the list'
);
select throws_ok(
  $$ select public.finish_id_file_deletions() $$,
  '42501', null,
  'signed-in people can''t record deletions'
);
select throws_ok(
  $$ select * from public.admin_id_files_waiting() $$,
  '42501', null,
  'only our team sees what''s waiting'
);
select set_config('request.jwt.claims', '{"sub": "45444444-4444-4444-4444-444444444444", "role": "authenticated", "aal": "aal2"}', true);
select is(
  (select files from public.admin_id_files_waiting()),
  :waiting_before + 9,
  'our team sees each file due more than an hour ago'
);

-- Storage deletes them, then the records follow.
reset role;
set local storage.allow_delete_query = 'true';
delete from storage.objects o
using public.id_files_to_delete() d
where o.bucket_id = d.bucket and o.name = d.path
  and split_part(d.path, '/', 1) in (select folder from mine);
set local role service_role;
select lives_ok(
  $$ select public.finish_id_file_deletions() $$,
  'the service role records what''s gone'
);

select is_empty(
  $$ select path from public.id_files_to_delete()
     where split_part(path, '/', 1) in (select folder from mine) $$,
  'nothing is left to delete'
);
reset role;

select results_eq(
  format($$ select document_path, selfie_path, images_deleted_at is not null, status::text
     from public.identity_checks where worker_id = %L $$, :'checked'),
  $$ values (null::text, null::text, true, 'verified') $$,
  'checked ID keeps its outcome, and says when its images went'
);
select results_eq(
  format($$ select document_path, document_deleted_at is not null, archived_at is null
     from public.worker_credentials where worker_id = %L and status = 'verified' $$, :'checked'),
  $$ values (null::text, true, true) $$,
  'a checked police certificate comes off its record, which stays'
);
select is(
  (select document_path from public.worker_credentials where worker_id = :'checked' and status = 'pending'),
  :'checked' || '/ticket-new.png',
  'the certificate waiting for its check keeps its file'
);
select results_eq(
  format($$ select document_path, selfie_path, images_deleted_at is not null, status::text
     from public.identity_checks where worker_id = %L $$, :'unfinished'),
  $$ values (null::text, null::text, true, 'pending') $$,
  'an unfinished sign-up''s ID comes off its record'
);
select is(
  (select onboarding_steps from public.workers where id = :'unfinished'),
  '{right-to-work,tickets}'::text[],
  'and its ID step is to do again'
);
select results_eq(
  format($$ select document_path, archived_at is not null
     from public.worker_credentials where worker_id = %L $$, :'unfinished'),
  $$ values (null::text, true) $$,
  'an unfinished sign-up''s police certificate is taken off their tickets'
);
select results_eq(
  format($$ select document_path, images_deleted_at is not null
     from public.identity_checks where worker_id = %L $$, :'closed'),
  $$ values (null::text, true) $$,
  'a closed account''s ID comes off its record'
);

select * from finish();
rollback;
