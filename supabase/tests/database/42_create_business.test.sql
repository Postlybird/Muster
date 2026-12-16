-- Business sign-up saves the business and its owner together (Audit 04,
-- finding 04-04): both or neither, and only the server can do it.
begin;
create extension if not exists pgtap with schema extensions;

select plan(6);

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('61111111-1111-1111-1111-111111111111', 'owner@pgtap.test', now(), '{"signup_role": "business_user"}');

select ok(
  not has_function_privilege('authenticated', 'public.create_business(uuid, jsonb)', 'execute'),
  'signed-in people can''t call it'
);
select ok(
  not has_function_privilege('anon', 'public.create_business(uuid, jsonb)', 'execute'),
  'nor can anyone signed out'
);

set local role service_role;
select lives_ok(
  $$ select public.create_business('61111111-1111-1111-1111-111111111111',
       '{"abn": "11111111111", "legal_name": "PGTAP ONE PTY LTD", "abn_status": "active",
         "abr_checked_at": "2026-12-16T00:00:00Z", "onboarding_steps": ["abn", "details"],
         "created_by": "61111111-1111-1111-1111-111111111111"}') $$,
  'the server makes a business'
);
reset role;

select results_eq(
  $$ select b.status::text, b.onboarding_steps, bu.profile_id, bu.role::text, bu.accepted_at is not null
     from public.businesses b
     join public.business_users bu on bu.business_id = b.id
     where b.abn = '11111111111' $$,
  $$ values ('draft', array['abn', 'details'], '61111111-1111-1111-1111-111111111111'::uuid, 'owner', true) $$,
  'with its owner, and the defaults for what it leaves out'
);

-- Someone who doesn't exist as the owner: saving them fails, so the
-- business saved just before is undone with it.
set local role service_role;
select throws_ok(
  $$ select public.create_business('99999999-9999-9999-9999-999999999999',
       '{"abn": "22222222222", "legal_name": "PGTAP TWO PTY LTD", "abn_status": "active",
         "abr_checked_at": "2026-12-16T00:00:00Z"}') $$,
  '23503',
  null,
  'a failure saving the owner fails the whole sign-up'
);
reset role;
select is(
  (select count(*)::integer from public.businesses where abn = '22222222222'),
  0,
  'and leaves no business behind'
);

select * from finish();
rollback;
