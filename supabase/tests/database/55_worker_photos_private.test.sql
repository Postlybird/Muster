-- Workers' photos (Codex focused re-check): the store takes only JPEGs (the
-- app uploads a redrawn copy, without what the phone kept in the photo), a
-- business reads only a worker's current photo, and photos a worker
-- replaced or never saved are deleted a day after upload.
begin;
create extension if not exists pgtap with schema extensions;

select plan(9);

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('55111111-1111-1111-1111-111111111111', 'worker@pgtap55.test', now(), '{}'),
  ('55611111-1111-1111-1111-111111111111', 'owner@pgtap55.test', now(), '{"signup_role": "business_user"}'),
  ('55622222-2222-2222-2222-222222222222', 'other@pgtap55.test', now(), '{"signup_role": "business_user"}');

select id as worker from public.workers where profile_id = '55111111-1111-1111-1111-111111111111' \gset

insert into public.businesses (id, abn, legal_name, trading_name, abn_status, abr_checked_at, status,
  account_terms_approved, created_by) values
  ('b5511111-0000-0000-0000-000000000001', '55111111111', 'PGTAP 55 PTY LTD', 'Fifty-five', 'active', now(),
   'approved', true, '55611111-1111-1111-1111-111111111111'),
  ('b5522222-0000-0000-0000-000000000002', '55222222222', 'PGTAP 55 OTHER PTY LTD', 'Other', 'active', now(),
   'approved', true, '55622222-2222-2222-2222-222222222222');
insert into public.business_users (id, business_id, profile_id, role, accepted_at) values
  ('c5511111-0000-0000-0000-000000000001', 'b5511111-0000-0000-0000-000000000001',
   '55611111-1111-1111-1111-111111111111', 'owner', now()),
  ('c5522222-0000-0000-0000-000000000002', 'b5522222-0000-0000-0000-000000000002',
   '55622222-2222-2222-2222-222222222222', 'owner', now());
-- The worker is a favourite of the first business.
insert into public.favourites (business_id, worker_id)
values ('b5511111-0000-0000-0000-000000000001', :'worker');

-- Their current photo, one they replaced a month ago, and one uploaded an
-- hour ago that isn't saved yet.
update public.workers set photo_path = :'worker' || '/photo-current.jpg' where id = :'worker';
insert into storage.objects (bucket_id, name, created_at) values
  ('worker-photos', :'worker' || '/photo-current.jpg', now() - interval '10 days'),
  ('worker-photos', :'worker' || '/photo-old.jpg', now() - interval '30 days'),
  ('worker-photos', :'worker' || '/photo-new.jpg', now() - interval '1 hour');

select is(
  (select allowed_mime_types from storage.buckets where id = 'worker-photos'),
  array['image/jpeg']::text[],
  'the photo store takes only JPEGs'
);
select hasnt_function(
  'public', 'business_can_see_worker_folder', array['text'],
  'nothing gives a business a worker''s whole folder'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "55611111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select results_eq(
  $$ select name from storage.objects where bucket_id = 'worker-photos' $$,
  format($$ values (%L::text) $$, :'worker' || '/photo-current.jpg'),
  'a business reads the worker''s current photo, and no other'
);

select set_config('request.jwt.claims', '{"sub": "55622222-2222-2222-2222-222222222222", "role": "authenticated"}', true);
select is_empty(
  $$ select name from storage.objects where bucket_id = 'worker-photos' $$,
  'a business the worker has nothing to do with reads none'
);

select set_config('request.jwt.claims', '{"sub": "55111111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select is(
  (select count(*)::integer from storage.objects
   where bucket_id = 'worker-photos' and split_part(name, '/', 1) = :'worker'),
  3,
  'the worker still reads their own'
);
reset role;

create temporary table mine as select :'worker'::text as folder;
grant select on mine to service_role;

set local role service_role;
select bag_eq(
  $$ select bucket, path from public.id_files_to_delete()
     where split_part(path, '/', 1) in (select folder from mine) $$,
  format($$ values ('worker-photos', %L) $$, :'worker' || '/photo-old.jpg'),
  'a replaced photo is deleted; the current one stays, and a new one waits a day while its form may be open'
);
reset role;

-- They save the new photo.
update public.workers set photo_path = :'worker' || '/photo-new.jpg' where id = :'worker';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "55611111-1111-1111-1111-111111111111", "role": "authenticated"}', true);
select results_eq(
  $$ select name from storage.objects where bucket_id = 'worker-photos' $$,
  format($$ values (%L::text) $$, :'worker' || '/photo-new.jpg'),
  'once they change it, the business reads only the new one'
);
reset role;

set local role service_role;
select bag_eq(
  $$ select bucket, path from public.id_files_to_delete()
     where split_part(path, '/', 1) in (select folder from mine) $$,
  format($$ values ('worker-photos', %L), ('worker-photos', %L) $$,
    :'worker' || '/photo-old.jpg', :'worker' || '/photo-current.jpg'),
  'and the photo it replaced is deleted too'
);
select is(
  (select count(*)::integer from public.id_files_to_delete(:'worker')),
  2,
  'the list can be for one worker'
);
reset role;

select * from finish();
rollback;
