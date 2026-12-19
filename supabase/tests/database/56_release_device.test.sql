-- A browser or phone stops getting the last person's notifications once
-- someone else opens the app on it (Codex focused re-check): presenting
-- the device's own push address or app token takes it off whoever turned
-- notifications on there. Nobody can take off a device they don't name,
-- their own stays theirs, and only someone signed in can ask.
begin;
create extension if not exists pgtap with schema extensions;

select plan(9);

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('56111111-1111-1111-1111-111111111111', 'first@pgtap56.test', now(), '{}'),
  ('56222222-2222-2222-2222-222222222222', 'next@pgtap56.test', now(), '{}');

-- The first worker turned notifications on in this browser and this phone,
-- and on another phone of theirs; the next worker on their own phone.
insert into public.push_subscriptions (profile_id, endpoint, p256dh, auth) values
  ('56111111-1111-1111-1111-111111111111', 'https://push.example/pgtap56/shared', 'k', 'a'),
  ('56222222-2222-2222-2222-222222222222', 'https://push.example/pgtap56/next', 'k', 'a');
insert into public.app_devices (profile_id, platform, token) values
  ('56111111-1111-1111-1111-111111111111', 'android', 'pgtap56-shared-phone-token'),
  ('56111111-1111-1111-1111-111111111111', 'android', 'pgtap56-other-phone-token'),
  ('56222222-2222-2222-2222-222222222222', 'android', 'pgtap56-next-phone-token');

set local role anon;
select throws_ok(
  $$ select public.release_device('https://push.example/pgtap56/shared') $$,
  '42501',
  null,
  'nobody signed in can take a device off anyone'
);
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "56222222-2222-2222-2222-222222222222", "role": "authenticated"}', true);

select is(
  public.release_device(p_endpoint => 'https://push.example/pgtap56/shared'),
  true,
  'the next person here takes the browser off the last person''s account'
);
select is(
  public.release_device(p_token => 'pgtap56-shared-phone-token'),
  true,
  'and the phone'
);
select is(
  public.release_device(p_endpoint => 'https://push.example/pgtap56/next', p_token => 'pgtap56-next-phone-token'),
  false,
  'a device of their own stays theirs'
);
select is(
  public.release_device(p_endpoint => 'https://push.example/pgtap56/nobody'),
  false,
  'and one that''s nobody''s is nothing to take'
);
reset role;

select is(
  (select count(*)::integer from public.push_subscriptions where endpoint like 'https://push.example/pgtap56/%'
     and profile_id = '56111111-1111-1111-1111-111111111111'),
  0,
  'the last person gets nothing more in that browser'
);
select results_eq(
  $$ select token from public.app_devices
     where profile_id = '56111111-1111-1111-1111-111111111111' $$,
  array['pgtap56-other-phone-token'],
  'and keeps the phone nobody else named'
);
select results_eq(
  $$ select endpoint from public.push_subscriptions
     where profile_id = '56222222-2222-2222-2222-222222222222' $$,
  array['https://push.example/pgtap56/next'],
  'the next person keeps their browser'
);
select results_eq(
  $$ select token from public.app_devices
     where profile_id = '56222222-2222-2222-2222-222222222222' $$,
  array['pgtap56-next-phone-token'],
  'and their phone'
);

select * from finish();
rollback;
