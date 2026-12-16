-- Messages that really go (Audit 04): the notifications job claims due
-- messages for two minutes, urgent first, so two senders never send the
-- same one at once, and one cut off part-way is tried again once its claim
-- runs out. Only the server can claim them.
begin;
create extension if not exists pgtap with schema extensions;

select plan(10);

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'worker.a@pgtap.test', now(), '{}');

insert into public.notifications
  (id, profile_id, template, title, body, message, urgent, send_after, sent_at, claimed_until, attempts)
values
  -- Due ten minutes ago.
  ('b0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'activated',
   't', 'b', 'm', false, now() - interval '10 minutes', null, null, 0),
  -- An urgent one, due a minute ago.
  ('b0000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'urgent_offer',
   't', 'b', 'm', true, now() - interval '1 minute', null, null, 0),
  -- Held for quiet hours.
  ('b0000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'activated',
   't', 'b', 'm', false, now() + interval '1 hour', null, null, 0),
  -- Finished.
  ('b0000000-0000-0000-0000-000000000004', '11111111-1111-1111-1111-111111111111', 'activated',
   't', 'b', 'm', false, now() - interval '1 hour', now(), null, 1),
  -- Being sent.
  ('b0000000-0000-0000-0000-000000000005', '11111111-1111-1111-1111-111111111111', 'activated',
   't', 'b', 'm', false, now() - interval '1 hour', null, now() + interval '1 minute', 1),
  -- A send cut off part-way: its claim ran out.
  ('b0000000-0000-0000-0000-000000000006', '11111111-1111-1111-1111-111111111111', 'activated',
   't', 'b', 'm', false, now() - interval '5 minutes', null, now() - interval '1 second', 2);

select results_eq(
  $$ select id from public.claim_notifications(null, 1) $$,
  $$ values ('b0000000-0000-0000-0000-000000000002'::uuid) $$,
  'urgent messages go first'
);
select set_eq(
  $$ select id from public.claim_notifications() $$,
  array['b0000000-0000-0000-0000-000000000001'::uuid, 'b0000000-0000-0000-0000-000000000006'::uuid],
  'then the rest that are due, and any whose claim ran out'
);
select is_empty(
  $$ select id from public.claim_notifications() $$,
  'a message is claimed by one sender at a time'
);
select results_eq(
  $$ select id::text, attempts from public.notifications
     where id in ('b0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000006')
     order by id $$,
  $$ values ('b0000000-0000-0000-0000-000000000001', 1), ('b0000000-0000-0000-0000-000000000006', 3) $$,
  'each claim counts as an attempt'
);
select is(
  (select claimed_until from public.notifications where id = 'b0000000-0000-0000-0000-000000000001'),
  now() + interval '2 minutes',
  'for two minutes'
);

-- A message just made is sent straight away, if nothing else has it.
update public.notifications set claimed_until = null where id = 'b0000000-0000-0000-0000-000000000001';
select results_eq(
  $$ select id from public.claim_notifications(array['b0000000-0000-0000-0000-000000000001'::uuid], 1) $$,
  $$ values ('b0000000-0000-0000-0000-000000000001'::uuid) $$,
  'one message can be claimed by its id'
);
select is_empty(
  $$ select id from public.claim_notifications(array['b0000000-0000-0000-0000-000000000003'::uuid], 1) $$,
  'but not before it''s due'
);

select throws_ok(
  $$ update public.notifications set delivered_by = '{fax}' where id = 'b0000000-0000-0000-0000-000000000001' $$,
  '23514', null, 'delivered by push, text or email only'
);

select ok(
  not has_function_privilege('anon', 'public.claim_notifications(uuid[], integer)', 'execute')
    and not has_function_privilege('authenticated', 'public.claim_notifications(uuid[], integer)', 'execute'),
  'only the server claims messages'
);
select ok(
  has_function_privilege('service_role', 'public.claim_notifications(uuid[], integer)', 'execute'),
  'which it can'
);

select * from finish();
rollback;
