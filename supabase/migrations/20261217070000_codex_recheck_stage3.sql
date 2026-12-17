-- Codex's re-check, Stage 3 (owner, 17/12/2026). The site version before
-- this one works with it: job_emails_due() is new, and my_shifts() only
-- gains a column.

-- The emails to whoever posted a job that are due but weren't saved when
-- the worker applied or accepted (notify() couldn't save them), for the
-- five-minute job to send (`sendMissedJobEmails()`): the first applicant to
-- a job filled by picking, while an application still waits on a shift to
-- come; and "all booked" for a first-in job with no open shift and a booked
-- shift to come. Sending marks the job, and each email's key stops a copy.
create function public.job_emails_due()
returns table (job_id uuid, kind text)
language sql
stable
security definer
set search_path = ''
as $$
  select j.id, 'first_applicant'
  from public.jobs j
  where j.status = 'posted' and j.fill_mode = 'pick'
    and j.posted_by is not null and j.first_applicant_emailed_at is null
    and exists (
      select 1 from public.applications a
      join public.shifts s on s.id = a.shift_id
      where s.job_id = j.id and a.status = 'applied' and s.starts_at > now()
    )
  union all
  select j.id, 'job_filled'
  from public.jobs j
  where j.status = 'posted' and j.fill_mode = 'auto'
    and j.posted_by is not null and j.filled_emailed_at is null
    and not exists (
      select 1 from public.shifts s where s.job_id = j.id and s.status = 'open'
    )
    and exists (
      select 1 from public.shifts s
      where s.job_id = j.id and s.status = 'filled' and s.starts_at > now()
    );
$$;

revoke execute on function public.job_emails_due() from public, anon, authenticated;
grant execute on function public.job_emails_due() to service_role;

-- A worker's shifts, now saying whether each one's pay includes the urgent
-- call-out loading: from the booking's own terms, or the price for an
-- application. Work made a call-out after a booking keeps that booking's
-- terms, so its page doesn't promise the loading (Codex re-check).
drop function public.my_shifts(uuid);

create function public.my_shifts(p_job_id uuid default null)
returns table (
  shift_id uuid,
  job_id uuid,
  starts_at timestamptz,
  ends_at timestamptz,
  break_minutes smallint,
  job_type public.job_type,
  category_name text,
  business_name text,
  suburb text,
  state text,
  application_status public.application_status,
  assignment_id uuid,
  assignment_status public.assignment_status,
  hourly_cents integer,
  estimate_cents integer,
  callout_loading boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    s.id, j.id, s.starts_at, s.ends_at, s.break_minutes, j.type, c.name,
    coalesce(b.trading_name, b.legal_name), si.suburb, si.state, a.status, x.id, x.status,
    coalesce(r.pay_hourly_cents, p.hourly_cents), coalesce(r.estimate_pay_cents, p.estimate_cents),
    jsonb_typeof(coalesce(r.cost_rules, p.cost_rules) -> 'urgent') is not distinct from 'object'
  from public.applications a
  join public.shifts s on s.id = a.shift_id
  join public.jobs j on j.id = s.job_id
  join public.businesses b on b.id = j.business_id
  join public.sites si on si.id = j.site_id
  join public.categories c on c.id = j.category_id
  left join public.shift_pay p on p.shift_id = s.id
  left join lateral (
    select x.id, x.status from public.assignments x
    where x.shift_id = s.id and x.worker_id = a.worker_id
    order by (x.status = 'confirmed') desc, x.created_at desc
    limit 1
  ) x on true
  left join public.assignment_rates r on r.assignment_id = x.id
  where a.worker_id = public.my_worker_id()
    and a.status <> 'withdrawn'
    and (p_job_id is null or j.id = p_job_id)
  order by s.starts_at;
$$;

grant execute on function public.my_shifts(uuid) to authenticated;
