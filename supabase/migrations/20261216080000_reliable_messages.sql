-- Messages that really go (Audit 04). A message is now tried until it's
-- delivered, withdrawn or given up, never lost once claimed: a failed send
-- is tried again 1, 5, 15 and 60 minutes later, then hourly, for up to 24
-- hours (call-out offers: 30 minutes). `sent_at` still marks a message
-- finished, so the site version before this keeps working.
alter table public.notifications
  add column attempts integer not null default 0,
  -- Held by one sender for two minutes. A send cut off part-way runs out,
  -- and the message is tried again.
  add column claimed_until timestamptz,
  -- When the notification, text or email service accepted it, and which.
  add column delivered_at timestamptz,
  add column delivered_by text[] not null default '{}'
    check (delivered_by <@ array['push', 'sms', 'email']::text[]),
  -- It no longer applied when it was due: the person closed their account,
  -- or the booking or shift it's about changed. Hidden from the inbox.
  add column withdrawn_at timestamptz,
  add column withdrawn_reason text
    check (withdrawn_reason in ('account_closed', 'booking_ended', 'offer_closed')),
  add column gave_up_at timestamptz,
  add column last_error text check (char_length(last_error) <= 500),
  -- Texts go at most once: marked before sending, never tried again.
  add column texted_at timestamptz,
  -- The shifts a booking message, reminder or call-out offer is about.
  add column shift_ids uuid[] not null default '{}';

-- Claims messages to send, for two minutes: the ones given, or the next
-- ones due (urgent first, then oldest). Each claim counts as an attempt.
create function public.claim_notifications(p_ids uuid[] default null, p_limit integer default 10)
returns setof public.notifications
language sql
set search_path = ''
as $$
  update public.notifications n
  set claimed_until = now() + interval '2 minutes',
    attempts = n.attempts + 1
  where n.id in (
    select id from public.notifications
    where sent_at is null
      and send_after <= now()
      and (claimed_until is null or claimed_until <= now())
      and (p_ids is null or id = any (p_ids))
    order by urgent desc, send_after
    limit p_limit
    for update skip locked
  )
  returning n.*;
$$;

revoke execute on function public.claim_notifications(uuid[], integer) from public, anon, authenticated;
grant execute on function public.claim_notifications(uuid[], integer) to service_role;

-- Every minute (it was every 10), so a failed send is tried again soon and
-- urgent messages still waiting go out within a minute.
select cron.schedule('notifications', '* * * * *',
  $$select public.call_scheduled_job('notifications')$$);
