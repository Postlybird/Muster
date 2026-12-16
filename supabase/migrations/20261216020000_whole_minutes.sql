-- Timesheets keep whole minutes, rounded in the worker's favour (owner,
-- 15/12/2026; Codex audit 02): the start rounded down to the minute, and
-- the time worked rounded up, so a shift is paid at most a minute more
-- than was clocked and every part of the app counts the same minutes.
-- The clock times themselves stay as they were, in recorded_start and
-- recorded_finish. Otherwise as before (20261028150000_timesheets.sql).
create or replace function public.record_timesheet(p_assignment_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  b record;
  t record;
  v_in timestamptz;
  v_out timestamptz;
  v_start timestamptz;
  v_finish timestamptz;
  v_id uuid;
begin
  select x.id, x.worker_id, x.status, s.job_id, s.starts_at, s.ends_at, s.break_minutes
    into b
  from public.assignments x
  join public.shifts s on s.id = x.shift_id
  where x.id = p_assignment_id
  for update of x;
  if not found or b.status <> 'confirmed' then
    return null;
  end if;
  select
    coalesce(
      min(e.occurred_at) filter (where e.kind = 'clock_in'),
      min(e.occurred_at) filter (where e.kind = 'arrival_confirmed')
    ),
    min(e.occurred_at) filter (where e.kind = 'clock_out')
    into v_in, v_out
  from public.attendance_events e
  where e.assignment_id = b.id;
  if v_in is null then
    return null;
  end if;
  v_finish := greatest(coalesce(v_out, b.ends_at), v_in);
  v_start := least(greatest(v_in, b.starts_at), v_finish);
  v_finish := date_trunc('minute', v_start)
    + make_interval(mins => ceil(extract(epoch from (v_finish - v_start)) / 60)::integer);
  v_start := date_trunc('minute', v_start);

  select tt.id, tt.status, tt.recorded_finish into t
  from public.timesheets tt
  where tt.assignment_id = b.id
  for update;
  if not found then
    insert into public.timesheets (
      assignment_id, worker_id, job_id, recorded_start, recorded_finish, start_at, finish_at,
      break_minutes, approve_by
    ) values (
      b.id, b.worker_id, b.job_id, v_in, v_out, v_start, v_finish,
      public.timesheet_break(v_start, v_finish, b.break_minutes),
      now() + make_interval(hours => public.setting_numeric('auto_approve_hours', 48)::integer)
    )
    returning id into v_id;
    return v_id;
  end if;
  if v_out is not null and t.recorded_finish is null and t.status = 'submitted' then
    update public.timesheets
    set recorded_finish = v_out, start_at = v_start, finish_at = v_finish,
      break_minutes = public.timesheet_break(v_start, v_finish, b.break_minutes)
    where id = t.id;
  end if;
  return t.id;
end;
$$;

revoke execute on function public.record_timesheet(uuid) from public, anon, authenticated;
