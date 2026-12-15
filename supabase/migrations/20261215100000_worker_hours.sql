-- A worker's hours across their shifts, as their pay needs them (owner,
-- 15/12/2026, after Codex's second audit):
-- - worker_booked_hours() takes over from worker_booked_minutes(): hours our
--   team rejected count as none, a booking's day is the day its hours
--   started, and each booking comes with its rates, its own daily limit and
--   whether its hours are settled. Its minutes round up to the whole minute,
--   in the worker's favour.
-- - overtime_from_other_shifts() counts each earlier day towards the week up
--   to that day's own limit, never less than this shift's.
-- - A pay run holds a booking's hours while the worker has another booking
--   that week, booked before it, whose hours aren't settled (still waiting
--   for the business, queried or not in yet): those hours decide what's
--   overtime on this one. pay_run_held() lists what's held.
-- worker_booked_minutes() stays until the site version reading
-- worker_booked_hours() is live.

-- Workers' bookings that start between two times, in the order the pay
-- reads them: when each was booked, the site's state, the local day its
-- hours started, the hours (the timesheet's once there is one, else the
-- roster), the rates kept with it and its daily overtime limit. Cancelled
-- bookings, no-shows and rejected hours don't count.
create function public.worker_booked_hours(
  p_worker_ids uuid[],
  p_from timestamptz,
  p_to timestamptz
)
returns table (
  worker_id uuid,
  assignment_id uuid,
  shift_id uuid,
  booked_at timestamptz,
  state text,
  day date,
  start_at timestamptz,
  finish_at timestamptz,
  break_minutes integer,
  minutes integer,
  -- Approved, so the hours won't change.
  settled boolean,
  daily_limit integer,
  cost_rules jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    x.worker_id, x.id, x.shift_id, x.created_at, si.state,
    (h.start_at at time zone public.state_time_zone(si.state))::date,
    h.start_at, h.finish_at, h.break_minutes,
    greatest(0, ceil(extract(epoch from (h.finish_at - h.start_at)) / 60)::integer
      - h.break_minutes),
    coalesce(t.status in ('approved', 'auto_approved', 'adjusted'), false),
    coalesce(
      (r.cost_rules #>> '{card,award,overtimeAfterMinutes}')::integer,
      round(public.setting_numeric('daily_overtime_after_hours', 7.6) * 60)::integer
    ),
    r.cost_rules
  from public.assignments x
  join public.shifts sh on sh.id = x.shift_id
  join public.jobs j on j.id = sh.job_id
  join public.sites si on si.id = j.site_id
  left join public.timesheets t on t.assignment_id = x.id
  left join public.assignment_rates r on r.assignment_id = x.id
  cross join lateral (
    select
      coalesce(t.start_at, sh.starts_at) as start_at,
      coalesce(t.finish_at, sh.ends_at) as finish_at,
      coalesce(t.break_minutes, sh.break_minutes)::integer as break_minutes
  ) h
  where x.worker_id = any (p_worker_ids)
    and x.status in ('confirmed', 'completed')
    and t.status is distinct from 'rejected'
    and sh.starts_at >= p_from
    and sh.starts_at < p_to;
$$;

-- Whether a worker's other shifts that day or week would put some of this
-- shift into overtime that it wouldn't have on its own. Each day counts
-- towards the week up to the highest daily limit of its bookings and this
-- shift, so the check is never laxer than the pay, which reads each earlier
-- shift on its own rates and all of them on this shift's, and pays the
-- higher (owner, 15/12/2026). overtimeFromOtherShifts() in
-- src/domain/overtime.ts is the same check.
create or replace function public.overtime_from_other_shifts(p_worker_id uuid, p_shift_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  t record;
  v_week date;
  v_day_minutes integer;
  v_day_cap integer;
  v_week_ordinary integer;
begin
  select
    sh.id,
    (sh.starts_at at time zone public.state_time_zone(si.state))::date as day,
    greatest(0, ceil(extract(epoch from (sh.ends_at - sh.starts_at)) / 60)::integer
      - sh.break_minutes) as minutes,
    coalesce(
      (p.cost_rules #>> '{card,award,overtimeAfterMinutes}')::integer,
      round(public.setting_numeric('daily_overtime_after_hours', 7.6) * 60)::integer
    ) as daily_limit
    into t
  from public.shifts sh
  join public.jobs j on j.id = sh.job_id
  join public.sites si on si.id = j.site_id
  left join public.shift_pay p on p.shift_id = sh.id
  where sh.id = p_shift_id;
  if not found then
    return false;
  end if;

  v_week := date_trunc('week', t.day)::date;
  select
    coalesce(sum(d.minutes) filter (where d.day = t.day), 0),
    coalesce(max(d.cap) filter (where d.day = t.day), t.daily_limit),
    coalesce(sum(least(d.minutes, d.cap)), 0)
    into v_day_minutes, v_day_cap, v_week_ordinary
  from (
    select b.day, sum(b.minutes)::integer as minutes,
      greatest(t.daily_limit, max(b.daily_limit)) as cap
    from public.worker_booked_hours(
      array[p_worker_id], (v_week - 1)::timestamptz, (v_week + 8)::timestamptz
    ) b
    where b.shift_id <> t.id and date_trunc('week', b.day)::date = v_week
    group by b.day
  ) d;

  return (v_day_minutes > 0 and v_day_minutes + t.minutes > t.daily_limit)
    or v_week_ordinary - least(v_day_minutes, v_day_cap)
      + least(v_day_minutes + t.minutes, v_day_cap)
      > round(public.setting_numeric('weekly_overtime_after_hours', 38) * 60);
end;
$$;

-- Whether a booking's pay has to wait for another of the worker's bookings
-- that week, booked before it, whose hours aren't settled: still waiting
-- for the business, queried, or not in yet (owner, 15/12/2026).
create function public.pay_waits_on_earlier_hours(p_assignment_id uuid)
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
      and (y.created_at, y.shift_id) < (x.created_at, x.shift_id)
    join public.shifts ys on ys.id = y.shift_id
    join public.jobs yj on yj.id = ys.job_id
    join public.sites ysi on ysi.id = yj.site_id
    left join public.timesheets yt on yt.assignment_id = y.id
    where x.id = p_assignment_id
      and date_trunc('week',
        coalesce(yt.start_at, ys.starts_at) at time zone public.state_time_zone(ysi.state))
        = date_trunc('week',
          coalesce(t.start_at, s.starts_at) at time zone public.state_time_zone(si.state))
      and (yt.id is null or yt.status in ('submitted', 'disputed'))
  );
$$;

-- What a run up to a moment can pay, as before, except hours that wait for
-- the worker's earlier-booked hours that week.
create or replace function public.pay_run_candidates(p_until timestamptz)
returns table (kind public.pay_line_kind, assignment_id uuid, timesheet_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select 'hours'::public.pay_line_kind, t.assignment_id, t.id
  from public.timesheets t
  join public.assignments x on x.id = t.assignment_id
  join public.shifts s on s.id = x.shift_id
  where t.status in ('approved', 'auto_approved', 'adjusted')
    and x.status in ('confirmed', 'completed')
    and s.starts_at < p_until
    and not exists (select 1 from public.pay_run_lines pl where pl.assignment_id = x.id)
    and not public.pay_waits_on_earlier_hours(x.id)
  union all
  select 'cancellation'::public.pay_line_kind, x.id, null::uuid
  from public.assignments x
  join public.shifts s on s.id = x.shift_id
  where x.status = 'cancelled_by_business'
    and s.starts_at < p_until
    and (
      coalesce(x.cancellation_charge_hours, 0) > 0
      or coalesce(x.cancellation_pay_hours, 0) > 0
      or exists (
        select 1 from public.attendance_events e
        where e.assignment_id = x.id and e.kind in ('clock_in', 'arrival_confirmed')
      )
    )
    and not exists (select 1 from public.timesheets t where t.assignment_id = x.id)
    and not exists (select 1 from public.pay_run_lines pl where pl.assignment_id = x.id);
$$;

-- Approved hours a run up to a moment holds back for that reason.
create function public.pay_run_held(p_until timestamptz)
returns table (timesheet_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select t.id
  from public.timesheets t
  join public.assignments x on x.id = t.assignment_id
  join public.shifts s on s.id = x.shift_id
  where t.status in ('approved', 'auto_approved', 'adjusted')
    and x.status in ('confirmed', 'completed')
    and s.starts_at < p_until
    and not exists (select 1 from public.pay_run_lines pl where pl.assignment_id = x.id)
    and public.pay_waits_on_earlier_hours(x.id);
$$;

revoke execute on function public.worker_booked_hours(uuid[], timestamptz, timestamptz),
  public.pay_waits_on_earlier_hours(uuid), public.pay_run_held(timestamptz)
  from public, anon, authenticated;
grant execute on function public.worker_booked_hours(uuid[], timestamptz, timestamptz),
  public.pay_waits_on_earlier_hours(uuid), public.pay_run_held(timestamptz) to service_role;
