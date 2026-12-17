-- Fixes from Codex's review of the whole platform (owner, 17/12/2026). Each
-- function keeps its inputs and outputs, so the site version before this one
-- works with it.
-- - book_worker(): one booking of a worker at a time, so two bookings at
--   the same moment can't both pass the clash, rest and overtime checks.
--   close_my_account() locks the worker first too.
-- - pay_waits_on_earlier_hours(): pay also waits for the worker's shift
--   that started in the day before, whenever it was booked and in any week,
--   as when it finished decides whether they had the rest between shifts.
-- - make_callout(): the old prices go, so nobody is booked at them before
--   the call-out prices are in.
-- - issue_credit_note(): the same credit note twice in 10 minutes is a
--   second press or a retry, and is refused.
-- - flag_unfilled_callouts(): a call-out posted close to its start is
--   flagged 10 minutes before it starts, if that's sooner than the wait.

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
  -- One booking of a worker at a time: a second, for another shift at the
  -- same moment, waits for this one and then sees it in the checks below.
  -- Each call books one worker and locks them before the shift, so two
  -- bookings can't wait on each other.
  perform 1 from public.workers w where w.id = p_worker_id for no key update;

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

-- Whether a booking's pay has to wait for another of the worker's bookings
-- whose hours aren't settled (still waiting for the business, queried, or
-- not in yet):
-- - one that week, booked before it: those hours decide what's overtime on
--   this one (owner, 15/12/2026);
-- - one that started in the day before it, whenever it was booked and in
--   any week: when it finished decides whether they had the rest between
--   shifts, and so this one's short rest pay (Codex review). A day here is
--   the longest a shift can be (14 hours) plus the rest.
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
          and coalesce(yt.start_at, ys.starts_at) > coalesce(t.start_at, s.starts_at)
            - interval '14 hours'
            - public.setting_numeric('rest_between_shifts_hours', 10)::float8 * interval '1 hour'
        )
      )
  );
$$;

-- Turns posted work into a call-out: work starting within 48 hours that
-- still needs people, with no applicants waiting to be picked. Its shifts'
-- prices go, as they have no call-out loading: until the caller prices them
-- again, booking says 'not_ready', so nobody takes one at the old price
-- (Codex review). The caller then re-matches the job, which prices the open
-- shifts with the call-out loading and tells the workers; the call-out job
-- does it every five minutes if that fails. People already booked keep
-- their terms.
create or replace function public.make_callout(p_job_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.jobs;
  v_open integer;
begin
  select * into v_job from public.jobs j where j.id = p_job_id for update;
  if not found or not public.is_business_manager(v_job.business_id) then
    raise exception 'Only owners and managers make call-outs' using errcode = '42501';
  end if;
  if v_job.status <> 'posted' then
    raise exception 'Only posted work can become a call-out' using errcode = 'check_violation';
  end if;
  if v_job.type = 'urgent' then
    raise exception 'It''s already a call-out' using errcode = 'check_violation';
  end if;
  select count(*) into v_open
  from public.shifts s
  where s.job_id = p_job_id and s.status = 'open' and s.starts_at > now();
  if v_open = 0 then
    raise exception 'Every shift is filled or has started' using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from public.shifts s
    where s.job_id = p_job_id and s.status = 'open' and s.starts_at > now() + interval '48 hours'
  ) then
    raise exception 'Call-outs are for work in the next 48 hours' using errcode = 'check_violation';
  end if;
  if exists (
    select 1
    from public.applications a
    join public.shifts s on s.id = a.shift_id
    where s.job_id = p_job_id and a.status = 'applied' and s.status = 'open'
  ) then
    raise exception 'Pick from your applicants first' using errcode = 'check_violation';
  end if;
  -- Filled shifts' too: one that reopens is a call-out shift.
  delete from public.shift_pay p
  using public.shifts s
  where p.shift_id = s.id and s.job_id = p_job_id and s.starts_at > now();
  update public.jobs
  set type = 'urgent', fill_mode = 'auto', favourites_first_minutes = null,
      callout_started_at = now(), callout_alerted_at = null
  where id = p_job_id;
  return v_open;
end;
$$;

-- As before, and the same credit note again within 10 minutes (the same
-- invoice, amount and reason) is refused: it's a second press, or a retry
-- of one that went through (Codex review). The invoice is locked first, so
-- two at once can't both pass.
create or replace function public.issue_credit_note(p_invoice uuid, p_total_cents integer, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice public.invoices;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_gst integer;
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only our team issues credit notes' using errcode = '42501';
  end if;
  if char_length(v_reason) < 3 then
    raise exception 'Say why it''s being credited' using errcode = 'check_violation';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'Keep the reason to 500 characters' using errcode = 'check_violation';
  end if;
  if p_total_cents is null or p_total_cents <= 0 then
    raise exception 'Enter an amount to credit' using errcode = 'check_violation';
  end if;

  select * into v_invoice from public.invoices where id = p_invoice for update;
  if not found then
    raise exception 'No such invoice' using errcode = 'no_data_found';
  end if;
  if exists (
    select 1 from public.credit_notes c
    where c.invoice_id = p_invoice and c.total_cents = p_total_cents
      and c.reason = v_reason and c.created_at > now() - interval '10 minutes'
  ) then
    raise exception 'That credit note has just been issued' using errcode = 'check_violation';
  end if;
  if v_invoice.credited_cents + p_total_cents > v_invoice.total_cents then
    raise exception 'That''s more than is left to credit on the invoice' using errcode = 'check_violation';
  end if;

  v_gst := round((v_invoice.credited_cents + p_total_cents)::numeric
      * v_invoice.gst_cents / v_invoice.total_cents)::integer
    - round(v_invoice.credited_cents::numeric
      * v_invoice.gst_cents / v_invoice.total_cents)::integer;

  insert into public.credit_notes (
    invoice_id, business_id, number, issued_on, reason,
    subtotal_cents, gst_cents, total_cents, issued_by
  )
  values (
    p_invoice, v_invoice.business_id, 'CN-' || nextval('public.credit_note_number_seq'),
    (now() at time zone 'Australia/Sydney')::date, v_reason,
    p_total_cents - v_gst, v_gst, p_total_cents, (select auth.uid())
  )
  returning id into v_id;

  update public.invoices
  set credited_cents = credited_cents + p_total_cents,
    status = case
      when status = 'issued' and credited_cents + p_total_cents = total_cents then 'credited'
      else status
    end
  where id = p_invoice;
  return v_id;
end;
$$;

-- Call-outs nobody has taken, flagged once, with how many workers they
-- reached: after the wait (the callout_alert_minutes setting), or 10
-- minutes before an open shift starts if that's sooner, so one posted
-- close to its start is flagged too (Codex review). The call-out job runs
-- every five minutes. Same inputs and outputs as before.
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
        where s.job_id = j.id and s.status = 'open' and s.starts_at > now()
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

-- As before, and the worker is locked first, as booking does: a booking
-- being made as they close their account finishes first, and then closing
-- refuses as they have a shift booked; one made after waits, then finds
-- them gone. So the two can't wait on each other, and nobody is booked as
-- their account closes (Codex review).
create or replace function public.close_my_account()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_role public.user_role;
  v_worker_id uuid;
  v_member record;
  v_closed_businesses uuid[] := '{}';
begin
  select p.role into v_role
  from public.profiles p
  where p.id = v_me and p.archived_at is null;
  if v_role is null then
    raise exception 'There''s no account to close' using errcode = '42501';
  end if;
  if v_role = 'admin' then
    raise exception 'Our team''s accounts are closed by another admin' using errcode = '42501';
  end if;

  if v_role = 'worker' then
    select w.id into v_worker_id
    from public.workers w
    where w.profile_id = v_me and w.archived_at is null
    for no key update;
    if v_worker_id is not null then
      if exists (
        select 1
        from public.assignments a
        join public.shifts s on s.id = a.shift_id
        where a.worker_id = v_worker_id
          and a.status = 'confirmed'
          and s.ends_at > now()
      ) then
        raise exception 'shifts_booked' using errcode = 'P0001',
          hint = 'Cancel your booked shifts first.';
      end if;

      update public.applications
      set status = 'withdrawn', decided_at = now()
      where worker_id = v_worker_id and status = 'applied';
      delete from public.shift_matches where worker_id = v_worker_id;
      delete from public.availability_weekly where worker_id = v_worker_id;
      delete from public.availability_blocks where worker_id = v_worker_id;
      update public.workers
      set photo_path = null,
          photo_status = null,
          photo_rejection_reason = null,
          bio = null,
          available_now_until = null,
          urgent_opt_in = false,
          status = 'offboarded',
          status_reason = 'Deleted their account',
          archived_at = now()
      where id = v_worker_id;
    end if;
  else
    for v_member in
      select bu.id, bu.business_id, bu.role
      from public.business_users bu
      where bu.profile_id = v_me and bu.archived_at is null
    loop
      if v_member.role = 'owner' and not exists (
        select 1
        from public.business_users o
        where o.business_id = v_member.business_id
          and o.role = 'owner'
          and o.profile_id is not null
          and o.profile_id <> v_me
          and o.archived_at is null
      ) then
        -- The last owner: closing their account closes the business, for
        -- everyone on its team. Its jobs, hours and invoices are kept.
        if exists (
          select 1
          from public.jobs j
          join public.shifts s on s.job_id = j.id
          where j.business_id = v_member.business_id
            and j.status = 'posted'
            and s.status in ('open', 'filled')
            and s.ends_at > now()
        ) then
          raise exception 'shifts_booked' using errcode = 'P0001',
            hint = 'Cancel your upcoming shifts first.';
        end if;
        update public.business_users
        set archived_at = now()
        where business_id = v_member.business_id and archived_at is null;
        update public.businesses
        set archived_at = now()
        where id = v_member.business_id and archived_at is null;
        v_closed_businesses := v_closed_businesses || v_member.business_id;
      else
        update public.business_users set archived_at = now() where id = v_member.id;
      end if;
    end loop;
  end if;

  delete from public.push_subscriptions where profile_id = v_me;
  delete from public.app_devices where profile_id = v_me;
  update public.profiles
  set closed_at = now(), archived_at = now()
  where id = v_me;

  return jsonb_build_object(
    'worker_id', v_worker_id,
    'closed_businesses', to_jsonb(v_closed_businesses)
  );
end;
$$;
