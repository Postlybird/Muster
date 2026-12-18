-- Codex's re-check of findings 27 to 39, Stage 2 (owner, 18/12/2026).
--
-- 53. Paid hours' costing can't change. The payroll file reads a paid
-- line's allowances and short rest top-up from its hours' costing, so a
-- costing worked out before a pay run was saved, and written after, could
-- have put different allowances in the file than the run paid. Paid hours
-- were left out when costing started, but nothing stopped the write.
--
-- 51. A costing that failed after our team found hours not worked is done
-- again by the timesheets job. The job only looked for approved hours not
-- yet costed or costed as other times, so a later shift whose pay changes
-- with them (the overtime of its week, or the rest before it) kept its old
-- pay until the pay run. `costed_at` is now when the costing read the
-- hours, so the job can tell which costings were read before a change.

-- Every write of a timesheet's costing comes through here.
create function public.timesheet_costs_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Paid hours are skipped, so the rest of the batch is saved. Waiting for
  -- the hours first means a pay run being saved (save_pay_run() holds its
  -- hours for update) is in before this looks, and one saved after this
  -- finds the costing as written, checks it and stops if it changed.
  perform 1 from public.timesheets t where t.id = new.timesheet_id for key share;
  if exists (select 1 from public.pay_run_lines pl where pl.timesheet_id = new.timesheet_id) then
    return null;
  end if;
  -- A costing that read the hours before the one saved did is out of date.
  if tg_op = 'UPDATE' and new.costed_at < old.costed_at then
    return null;
  end if;
  return new;
end;
$$;

create trigger timesheet_costs_guard before insert or update on public.timesheet_costs
  for each row execute function public.timesheet_costs_guard();

-- Approved hours to cost: not costed yet, or costed as other times, as
-- before; or costed from hours read before another of the worker's shifts
-- near them changed (found not worked, say), as theirs may change with it.
-- Shifts within 9 days, as costing reads. Paid hours are left alone, and
-- so are those of a booking that no longer stands, which aren't paid
-- (pay_run_candidates()) or counted (worker_booked_hours()).
create or replace function public.timesheets_to_cost(p_limit integer default 500)
returns table (timesheet_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select t.id
  from public.timesheets t
  join public.assignments a on a.id = t.assignment_id
  join public.shifts s on s.id = a.shift_id
  left join public.timesheet_costs k on k.timesheet_id = t.id
  where t.status in ('approved', 'auto_approved', 'adjusted')
    and a.status in ('confirmed', 'completed')
    and not exists (select 1 from public.pay_run_lines pl where pl.timesheet_id = t.id)
    and (
      k.timesheet_id is null
      or (k.start_at, k.finish_at, k.break_minutes) is distinct from (t.start_at, t.finish_at, t.break_minutes)
      or exists (
        select 1
        from public.timesheets o
        join public.assignments oa on oa.id = o.assignment_id
        join public.shifts os on os.id = oa.shift_id
        where o.worker_id = t.worker_id
          and o.updated_at > k.costed_at
          and os.starts_at between s.starts_at - interval '9 days' and s.starts_at + interval '9 days'
      )
    )
  order by t.approved_at
  limit p_limit;
$$;
