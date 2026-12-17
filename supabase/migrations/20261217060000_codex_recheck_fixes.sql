-- Fixes from Codex's re-check (owner, 17/12/2026). Each function keeps its
-- inputs and outputs, so the site version before this one works with it.
-- - book_worker(): the shift's price is held while the booking is made, so
--   making the work a call-out (which deletes it) or pricing it again
--   waits, and what's checked is what's copied; a price from before the
--   work became a call-out isn't used; and a booking without its terms is
--   never saved.
-- - pay_waits_on_earlier_hours(): pay waits for an unsettled earlier shift
--   that could still have finished within the rest before this one, as
--   hours can start as late as the rostered finish and run 16 hours.
-- - flag_unfilled_callouts(): a call-out posted just before it starts is
--   flagged at the next check, even once it has started.

create or replace function public.book_worker(
  p_shift_id uuid,
  p_worker_id uuid,
  -- Workers can only take shifts they can see; the business can pick an
  -- applicant at any time.
  p_check_visible boolean
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  s record;
  v_assignment uuid;
  v_booked integer;
  v_rules jsonb;
  v_copied integer;
  v_rest interval :=
    public.setting_numeric('rest_between_shifts_hours', 10)::float8 * interval '1 hour';
begin
  -- One booking of a worker at a time: a second, for another shift at the
  -- same moment, waits for this one and then sees it in the checks below.
  -- Each call books one worker and locks them before the shift, so two
  -- bookings can't wait on each other.
  perform 1 from public.workers w where w.id = p_worker_id for no key update;

  select sh.id, sh.starts_at, sh.ends_at, sh.headcount, sh.status, j.business_id,
    j.status as job_status, j.type as job_type, j.allow_overtime,
    b.status as business_status
    into s
  from public.shifts sh
  join public.jobs j on j.id = sh.job_id
  join public.businesses b on b.id = j.business_id
  where sh.id = p_shift_id
  for update of sh;

  if not found or s.job_status <> 'posted' or s.business_status <> 'approved'
    or s.starts_at <= now() or s.status not in ('open', 'filled') then
    return 'closed';
  end if;
  if exists (
    select 1 from public.assignments x
    where x.shift_id = p_shift_id and x.worker_id = p_worker_id and x.status = 'confirmed'
  ) then
    return 'already_booked';
  end if;
  if s.status = 'filled' then
    return 'full';
  end if;
  -- Their other bookings come first, so the reason they're given is the
  -- one that matters: matching already marks a too-close shift ineligible.
  if exists (
    select 1
    from public.assignments x
    join public.shifts o on o.id = x.shift_id
    where x.worker_id = p_worker_id and x.status = 'confirmed'
      and o.starts_at < s.ends_at and o.ends_at > s.starts_at
  ) then
    return 'clash';
  end if;
  if v_rest > interval '0' and exists (
    select 1
    from public.assignments x
    join public.shifts o on o.id = x.shift_id
    where x.worker_id = p_worker_id and x.status = 'confirmed' and o.id <> p_shift_id
      and o.starts_at < s.ends_at + v_rest and o.ends_at + v_rest > s.starts_at
  ) then
    return 'short_rest';
  end if;
  if not exists (
    select 1
    from public.shift_matches m
    join public.workers w on w.id = m.worker_id
    where m.shift_id = p_shift_id and m.worker_id = p_worker_id and m.eligible
      and w.status = 'active' and w.archived_at is null
      and (not p_check_visible or m.visible_from <= now())
  ) or exists (
    select 1 from public.blocks bl
    where bl.business_id = s.business_id and bl.worker_id = p_worker_id
      and bl.archived_at is null
  ) then
    return 'not_eligible';
  end if;
  -- The price this booking copies, held until it's made: making the work a
  -- call-out (which deletes it) or pricing it again waits for this booking,
  -- so what's checked here is what's copied below (Codex re-check). One
  -- without the call-out loading on a call-out is from before the change
  -- and isn't used: the call-out job prices it again within five minutes.
  select p.cost_rules into v_rules
  from public.shift_pay p
  where p.shift_id = p_shift_id
  for share;
  if v_rules is null
    or (jsonb_typeof(v_rules -> 'urgent') is not distinct from 'object')
      <> (s.job_type = 'urgent') then
    return 'not_ready';
  end if;
  if p_check_visible and not s.allow_overtime
    and public.overtime_from_other_shifts(p_worker_id, p_shift_id) then
    return 'overtime';
  end if;

  -- A reminder that would go out straight away is redundant: they've just
  -- booked.
  insert into public.assignments (
    shift_id, worker_id, confirmed_by, reminded_day_before_at, reminded_soon_at
  )
  values (
    p_shift_id, p_worker_id, (select auth.uid()),
    case when s.starts_at <= now() + interval '24 hours' then now() end,
    case when s.starts_at <= now() + interval '2 hours' then now() end
  )
  returning id into v_assignment;

  insert into public.assignment_rates (
    assignment_id, rate_card_id, bill_rate_rule_id, cost_rules, pay_hourly_cents,
    bill_hourly_cents, estimate_pay_cents, estimate_bill_cents, estimate_margin_cents
  )
  select v_assignment, p.rate_card_id, p.bill_rate_rule_id, p.cost_rules, p.hourly_cents,
    p.bill_hourly_cents, p.estimate_cents, p.estimate_bill_cents, p.estimate_margin_cents
  from public.shift_pay p
  where p.shift_id = p_shift_id;
  -- A booking is never saved without the terms it's paid and charged on.
  get diagnostics v_copied = row_count;
  if v_copied <> 1 then
    raise exception 'Couldn''t save this booking''s pay. Try again in a minute';
  end if;

  insert into public.applications (shift_id, worker_id, status, decided_at)
  values (p_shift_id, p_worker_id, 'booked', now())
  on conflict (shift_id, worker_id) do update set status = 'booked', decided_at = now();

  select count(*) into v_booked
  from public.assignments x
  where x.shift_id = p_shift_id and x.status = 'confirmed';
  if v_booked >= s.headcount then
    update public.shifts set status = 'filled' where id = p_shift_id;
    -- Everyone else waiting on it hears it's gone.
    update public.applications set status = 'declined', decided_at = now()
    where shift_id = p_shift_id and status = 'applied';
  end if;
  return 'booked';
end;
$$;

-- Whether a booking's pay has to wait for another of the worker's bookings
-- whose hours aren't settled (still waiting for the business, queried, or
-- not in yet):
-- - one that week, booked before it: those hours decide what's overtime on
--   this one (owner, 15/12/2026);
-- - an earlier one that could still have finished within the rest before
--   this one started, whenever it was booked and in any week: when it
--   finished decides whether they had the rest between shifts, and so this
--   one's short rest pay. Its hours can start as late as its rostered
--   finish and run 16 hours (check_timesheet_times()), so it could finish
--   up to 16 hours after its rostered finish (Codex re-check).
create or replace function public.pay_waits_on_earlier_hours(p_assignment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.assignments x
    join public.shifts s on s.id = x.shift_id
    join public.jobs j on j.id = s.job_id
    join public.sites si on si.id = j.site_id
    left join public.timesheets t on t.assignment_id = x.id
    join public.assignments y
      on y.worker_id = x.worker_id and y.id <> x.id
      and y.status in ('confirmed', 'completed')
    join public.shifts ys on ys.id = y.shift_id
    join public.jobs yj on yj.id = ys.job_id
    join public.sites ysi on ysi.id = yj.site_id
    left join public.timesheets yt on yt.assignment_id = y.id
    where x.id = p_assignment_id
      and (yt.id is null or yt.status in ('submitted', 'disputed'))
      and (
        (
          (y.created_at, y.shift_id) < (x.created_at, x.shift_id)
          and date_trunc('week',
            coalesce(yt.start_at, ys.starts_at) at time zone public.state_time_zone(ysi.state))
            = date_trunc('week',
              coalesce(t.start_at, s.starts_at) at time zone public.state_time_zone(si.state))
        )
        or (
          public.setting_numeric('rest_between_shifts_hours', 10) > 0
          and coalesce(yt.start_at, ys.starts_at) < coalesce(t.start_at, s.starts_at)
          and ys.ends_at + interval '16 hours'
            + public.setting_numeric('rest_between_shifts_hours', 10)::float8 * interval '1 hour'
            > coalesce(t.start_at, s.starts_at)
        )
      )
  );
$$;

-- Call-outs nobody has taken, flagged once, with how many workers they
-- reached: after the wait (the callout_alert_minutes setting), or 10
-- minutes before an open shift starts if that's sooner. The call-out job
-- runs every five minutes, so one posted after the last check before its
-- start is flagged at the next, in its first 15 minutes (Codex re-check).
-- Same inputs and outputs as before.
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
      and exists (
        select 1 from public.shifts s
        where s.job_id = j.id and s.status = 'open'
          and s.starts_at > now() - interval '15 minutes'
          and (
            coalesce(j.callout_started_at, j.posted_at) <= now()
              - make_interval(mins => public.setting_numeric('callout_alert_minutes', 20)::integer)
            or s.starts_at <= now() + interval '10 minutes'
          )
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
