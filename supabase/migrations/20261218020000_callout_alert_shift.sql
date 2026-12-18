-- Codex targeted re-check (33): the late call-out alert is about one shift,
-- returned as `shift_id`, so the message names it and says, as it is when
-- it goes, how many it still needs and whether it has started. It's the
-- first open one that was a call-out before it started: a shift that
-- started before the rest of its job became a call-out isn't one, so it
-- can't take the job's only alert.
--
-- The site before this one reads the first three columns and ignores the
-- fourth.

drop function public.flag_unfilled_callouts();

create function public.flag_unfilled_callouts()
returns table (job_id uuid, waited_minutes integer, reach integer, shift_id uuid)
language sql
volatile
security definer
set search_path = ''
as $$
  with due as (
    select j.id, coalesce(j.callout_started_at, j.posted_at) as started, s.id as shift_id
    from public.jobs j
    cross join lateral (
      select s.id
      from public.shifts s
      where s.job_id = j.id and s.status = 'open'
        and s.starts_at >= coalesce(j.callout_started_at, j.posted_at)
        and s.starts_at > now() - interval '15 minutes'
        and (
          coalesce(j.callout_started_at, j.posted_at) <= now()
            - make_interval(mins => public.setting_numeric('callout_alert_minutes', 20)::integer)
          or s.starts_at <= now() + interval '10 minutes'
        )
      order by s.starts_at, s.id
      limit 1
    ) s
    where j.type = 'urgent' and j.status = 'posted' and j.callout_alerted_at is null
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
    ),
    due.shift_id;
$$;

revoke execute on function public.flag_unfilled_callouts() from public, anon, authenticated;
grant execute on function public.flag_unfilled_callouts() to service_role;
