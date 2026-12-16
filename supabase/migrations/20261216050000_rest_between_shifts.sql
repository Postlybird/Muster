-- Rest between shifts (owner, 16/12/2026): a worker has at least 10 hours
-- off between the end of one shift and the start of the next, whoever
-- they're for (the rest_between_shifts_hours setting; 0 turns it off).
-- Matching no longer offers a shift that would leave less, and booking
-- refuses one with 'short_rest'. When the hours worked leave less (a shift
-- ran late), costing raises a 'short_rest' matter for our team, as the
-- next shift is paid at the higher rate until they've had the rest.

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
  v_rest interval :=
    public.setting_numeric('rest_between_shifts_hours', 10)::float8 * interval '1 hour';
begin
  select sh.id, sh.starts_at, sh.ends_at, sh.headcount, sh.status, j.business_id,
    j.status as job_status, j.allow_overtime, b.status as business_status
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
  if not exists (
    select 1 from public.shift_pay p where p.shift_id = p_shift_id and p.cost_rules is not null
  ) then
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

-- Applying for a shift too close to one they're booked on.
create or replace function public.apply_for_shifts(p_shift_ids uuid[], p_note text default null)
returns table (shift_id uuid, result text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_worker uuid := public.my_worker_id();
  v_note text := nullif(btrim(p_note), '');
  v_shift uuid;
  v_applied boolean := false;
  v_rest interval :=
    public.setting_numeric('rest_between_shifts_hours', 10)::float8 * interval '1 hour';
begin
  if v_worker is null then
    raise exception 'Only workers can apply for shifts' using errcode = '42501';
  end if;
  for v_shift in
    select sh.id
    from public.shifts sh
    join public.jobs j on j.id = sh.job_id
    where sh.id = any (p_shift_ids) and j.fill_mode = 'pick'
    order by sh.starts_at
  loop
    shift_id := v_shift;
    if exists (
      select 1 from public.applications a
      where a.shift_id = v_shift and a.worker_id = v_worker and a.status in ('applied', 'booked')
    ) then
      result := 'already_applied';
    elsif not exists (select 1 from public.my_shift_offers() o where o.shift_id = v_shift) then
      result := 'not_offered';
    elsif exists (
      select 1
      from public.assignments x
      join public.shifts o on o.id = x.shift_id
      join public.shifts t on t.id = v_shift
      where x.worker_id = v_worker and x.status = 'confirmed'
        and o.starts_at < t.ends_at and o.ends_at > t.starts_at
    ) then
      result := 'clash';
    elsif v_rest > interval '0' and exists (
      select 1
      from public.assignments x
      join public.shifts o on o.id = x.shift_id
      join public.shifts t on t.id = v_shift
      where x.worker_id = v_worker and x.status = 'confirmed' and o.id <> v_shift
        and o.starts_at < t.ends_at + v_rest and o.ends_at + v_rest > t.starts_at
    ) then
      result := 'short_rest';
    else
      insert into public.applications (shift_id, worker_id, note)
      values (v_shift, v_worker, v_note)
      on conflict (shift_id, worker_id)
        do update set status = 'applied', decided_at = null, note = excluded.note;
      result := 'applied';
      v_applied := true;
    end if;
    return next;
  end loop;
  -- The latest note counts for every shift of the job they're waiting on.
  if v_applied then
    update public.applications a
    set note = v_note
    from public.shifts s
    where s.id = a.shift_id and a.worker_id = v_worker and a.status = 'applied'
      and s.job_id in (select sh.job_id from public.shifts sh where sh.id = any (p_shift_ids))
      and a.note is distinct from v_note;
  end if;
end;
$$;

-- Hours worked that left less than the rest.
alter table public.admin_flags drop constraint admin_flags_kind_check;
alter table public.admin_flags add constraint admin_flags_kind_check check (
  kind in (
    'no_show', 'suspension', 'possible_no_show', 'outside_site', 'safety', 'work_limit',
    'timesheet_dispute', 'booking_at_risk', 'short_rest'
  )
);
