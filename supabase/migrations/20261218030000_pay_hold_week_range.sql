-- Codex's pre-pilot re-check (40; owner, 18/12/2026): pay waits for an
-- unsettled earlier booking whose hours a correction could still move into
-- the week, not only one whose hours are in it now. A start can be put as
-- early as 4 hours before the rostered start and as late as the rostered
-- finish (check_timesheet_hours()), so a Sunday-night shift whose worker
-- clocked in after midnight could still turn out to belong to the week
-- before, and the hours booked after it that week would then include
-- overtime. Same inputs and outputs as before.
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
            coalesce(t.start_at, s.starts_at) at time zone public.state_time_zone(si.state))
            between date_trunc('week',
                least(coalesce(yt.start_at, ys.starts_at), ys.starts_at - interval '4 hours')
                  at time zone public.state_time_zone(ysi.state))
              and date_trunc('week',
                greatest(coalesce(yt.start_at, ys.starts_at), ys.ends_at)
                  at time zone public.state_time_zone(ysi.state))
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
