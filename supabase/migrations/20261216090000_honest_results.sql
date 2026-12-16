-- Honest results (Audit 04): a call-out's reach is the workers its offer
-- reached, not those it was meant for, and our team can try a message that
-- couldn't be sent again. Builds on reliable messages (20261216080000).

-- Call-out offers by the shifts they're about, to count who they reached.
create index notifications_offers_idx on public.notifications
  using gin (shift_ids) where template = 'urgent_offer';

-- How many workers a call-out reached: their offer was delivered by text,
-- app notification or email. Same inputs and outputs as before.
create or replace function public.job_callout_reach(p_job_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case when public.can_see_job(p_job_id) then (
    select count(distinct n.profile_id)::integer
    from public.notifications n
    where n.template = 'urgent_offer'
      and n.delivered_at is not null
      and n.shift_ids && array(select s.id from public.shifts s where s.job_id = p_job_id)
  ) end;
$$;

-- Call-outs nobody has taken after the wait, flagged once, with how many
-- workers they reached (as above). Same inputs and outputs as before.
create or replace function public.flag_unfilled_callouts()
returns table (job_id uuid, waited_minutes integer, reach integer)
language sql
volatile
security definer
set search_path = ''
as $$
  with due as (
    select j.id, coalesce(j.callout_started_at, j.posted_at) as started
    from public.jobs j
    where j.type = 'urgent' and j.status = 'posted' and j.callout_alerted_at is null
      and coalesce(j.callout_started_at, j.posted_at) <= now()
        - make_interval(mins => public.setting_numeric('callout_alert_minutes', 20)::integer)
      and exists (
        select 1 from public.shifts s
        where s.job_id = j.id and s.status = 'open' and s.starts_at > now()
      )
    for update of j skip locked
  )
  update public.jobs j
  set callout_alerted_at = now()
  from due
  where j.id = due.id
  returning j.id,
    floor(extract(epoch from now() - due.started) / 60)::integer,
    (
      select count(distinct n.profile_id)::integer
      from public.notifications n
      where n.template = 'urgent_offer'
        and n.delivered_at is not null
        and n.shift_ids && array(select s.id from public.shifts s where s.job_id = j.id)
    );
$$;

-- Our team tries a message that couldn't be sent again (Admin → Unsent
-- messages), say once an email address is fixed: it's sent as if it were
-- due now, and given up again if it still can't go.
create function public.retry_notification(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only our team tries messages again' using errcode = '42501';
  end if;
  update public.notifications
  set gave_up_at = null, sent_at = null, claimed_until = null, send_after = now()
  where id = p_id and gave_up_at is not null;
  return found;
end;
$$;

revoke execute on function public.retry_notification(uuid) from public, anon;
grant execute on function public.retry_notification(uuid) to authenticated;
