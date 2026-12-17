-- Catch-up pay runs (Audit 05; owner, 16/12/2026). Hours from a week that
-- become payable after it's been run (held hours settled, hours approved
-- late) were paid only in the next week's run, a week late. Now our team
-- pays them in a catch-up run for the same week, with its own invoices and
-- payroll file, for an extra pay. A week has one weekly run, then any
-- number of catch-ups until a later week is run (that run pays what's left,
-- as before). Lines are still one per booking, so nothing is paid twice.
-- save_pay_run() is as before, with `p_catch_up` added; a call without it
-- (the site version before this one) saves a weekly run.

alter table public.pay_runs add column catch_up boolean not null default false;

alter table public.pay_runs drop constraint pay_runs_period_start_key;
create unique index pay_runs_one_weekly_run on public.pay_runs (period_start) where not catch_up;

drop function public.save_pay_run(date, uuid, jsonb, jsonb);

create function public.save_pay_run(
  p_period_start date,
  p_run_by uuid,
  p_invoices jsonb,
  p_lines jsonb,
  p_catch_up boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run uuid;
  v_until timestamptz := (p_period_start + 7)::timestamp at time zone 'Australia/Sydney';
  v_prefix text := coalesce(
    (select s.value #>> '{}' from public.settings s where s.key = 'invoice_prefix'), 'INV-'
  );
begin
  -- One run at a time.
  perform pg_advisory_xact_lock(hashtext('public.save_pay_run'));
  if extract(isodow from p_period_start) <> 1 then
    raise exception 'A run starts on a Monday' using errcode = 'check_violation';
  end if;
  if v_until > now() then
    raise exception 'That week isn''t over yet' using errcode = 'check_violation';
  end if;
  if p_catch_up then
    -- After the week's own run, and before a later week's.
    if not exists (
      select 1 from public.pay_runs r where r.period_start = p_period_start and not r.catch_up
    ) then
      raise exception 'That week hasn''t been run yet' using errcode = 'check_violation';
    end if;
    if exists (select 1 from public.pay_runs r where r.period_start > p_period_start) then
      raise exception 'A later week has been run, which pays these' using errcode = 'check_violation';
    end if;
  elsif exists (select 1 from public.pay_runs r where r.period_start >= p_period_start) then
    raise exception 'That week has already been run' using errcode = 'unique_violation';
  end if;
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then
    raise exception 'There''s nothing to pay or invoice' using errcode = 'check_violation';
  end if;
  if (
    select count(distinct l.business_id) from jsonb_to_recordset(p_lines) as l (business_id uuid)
  ) <> jsonb_array_length(coalesce(p_invoices, '[]')) then
    raise exception 'Each business with lines needs one invoice' using errcode = 'check_violation';
  end if;
  -- A line's parts add up to its charge. (A site version from before parts
  -- sends none.)
  if exists (
    select 1
    from jsonb_to_recordset(p_lines) as l (bill_cents integer, parts jsonb)
    where l.parts is not null
      and (
        jsonb_typeof(l.parts) <> 'array'
        or l.bill_cents is distinct from (
          select coalesce(sum((p ->> 'amount_cents')::integer), 0)
          from jsonb_array_elements(
            case when jsonb_typeof(l.parts) = 'array' then l.parts else '[]' end
          ) p
        )
      )
  ) then
    raise exception 'A line''s rates don''t add up to its charge' using errcode = 'check_violation';
  end if;
  -- Hold the hours still while they're checked and saved; approving or
  -- changing them waits, then finds them paid.
  perform 1 from public.timesheets t
  where t.id in (
    select (x ->> 'timesheet_id')::uuid from jsonb_array_elements(p_lines) x
    where x ->> 'timesheet_id' is not null
  )
  for update;
  -- Every line is owed (and not yet paid), belongs to its booking's worker
  -- and business, and hours are paid as approved and costed.
  if exists (
    select 1
    from jsonb_to_recordset(p_lines) as l (
      kind public.pay_line_kind, assignment_id uuid, timesheet_id uuid, worker_id uuid,
      business_id uuid, pay_cents integer, bill_cents integer
    )
    left join public.pay_run_candidates(v_until) c
      on c.kind = l.kind and c.assignment_id = l.assignment_id
      and c.timesheet_id is not distinct from l.timesheet_id
    left join public.assignments x on x.id = l.assignment_id
    left join public.shifts s on s.id = x.shift_id
    left join public.jobs j on j.id = s.job_id
    left join public.timesheets t on t.id = l.timesheet_id
    left join public.timesheet_costs k on k.timesheet_id = l.timesheet_id
    where c.assignment_id is null
      or x.worker_id is distinct from l.worker_id
      or j.business_id is distinct from l.business_id
      or (l.kind = 'hours' and (
        k.timesheet_id is null
        or (k.start_at, k.finish_at, k.break_minutes)
          is distinct from (t.start_at, t.finish_at, t.break_minutes)
        or k.pay_cents is distinct from l.pay_cents
        or k.bill_cents is distinct from l.bill_cents
      ))
  ) then
    raise exception 'Some hours changed while the run was being worked out. Try again'
      using errcode = 'check_violation';
  end if;

  insert into public.pay_runs (
    period_start, period_end, run_by, line_count, pay_cents, bill_cents, gst_cents, catch_up
  )
  values (
    p_period_start, p_period_start + 6, p_run_by, jsonb_array_length(p_lines),
    (select coalesce(sum((x ->> 'pay_cents')::integer), 0) from jsonb_array_elements(p_lines) x),
    (select coalesce(sum((x ->> 'subtotal_cents')::integer), 0) from jsonb_array_elements(p_invoices) x),
    (select coalesce(sum((x ->> 'gst_cents')::integer), 0) from jsonb_array_elements(p_invoices) x),
    coalesce(p_catch_up, false)
  )
  returning id into v_run;

  insert into public.invoices (
    pay_run_id, business_id, number, issued_on, due_on, subtotal_cents, gst_cents, total_cents
  )
  select v_run, i.business_id, v_prefix || nextval('public.invoice_number_seq'), i.issued_on,
    i.due_on, i.subtotal_cents, i.gst_cents, i.total_cents
  from jsonb_to_recordset(p_invoices) as i (
    business_id uuid, issued_on date, due_on date, subtotal_cents integer, gst_cents integer,
    total_cents integer
  )
  order by i.business_id;

  -- The job and PO numbers and the award come from the job and the
  -- booking's rate card as they are now.
  insert into public.pay_run_lines (
    pay_run_id, invoice_id, kind, assignment_id, timesheet_id, worker_id, business_id, work_date,
    start_at, finish_at, break_minutes, hours, work_type, site_name, allowance_cents, pay_cents,
    bill_cents, description, detail, job_number, po_number, award, parts
  )
  select v_run, inv.id, l.kind, l.assignment_id, l.timesheet_id, l.worker_id, l.business_id,
    l.work_date, l.start_at, l.finish_at, l.break_minutes, l.hours, l.work_type, l.site_name,
    coalesce(l.allowance_cents, 0), l.pay_cents, l.bill_cents, l.description, l.detail,
    j.number, j.po_number, rc.award, l.parts
  from jsonb_to_recordset(p_lines) as l (
    kind public.pay_line_kind, assignment_id uuid, timesheet_id uuid, worker_id uuid,
    business_id uuid, work_date date, start_at timestamptz, finish_at timestamptz,
    break_minutes smallint, hours numeric, work_type text, site_name text,
    allowance_cents integer, pay_cents integer, bill_cents integer, description text, detail text,
    parts jsonb
  )
  join public.invoices inv on inv.pay_run_id = v_run and inv.business_id = l.business_id
  join public.assignments x on x.id = l.assignment_id
  join public.shifts s on s.id = x.shift_id
  join public.jobs j on j.id = s.job_id
  left join public.assignment_rates ar on ar.assignment_id = l.assignment_id
  left join public.rate_cards rc on rc.id = ar.rate_card_id;

  if (select count(*) from public.pay_run_lines pl where pl.pay_run_id = v_run)
    <> jsonb_array_length(p_lines) then
    raise exception 'Every line needs its business''s invoice' using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from public.invoices inv
    where inv.pay_run_id = v_run
      and inv.subtotal_cents <> (
        select coalesce(sum(pl.bill_cents), 0) from public.pay_run_lines pl where pl.invoice_id = inv.id
      )
  ) then
    raise exception 'An invoice doesn''t add up to its lines' using errcode = 'check_violation';
  end if;
  return v_run;
end;
$$;

grant execute on function public.save_pay_run(date, uuid, jsonb, jsonb, boolean) to service_role;
