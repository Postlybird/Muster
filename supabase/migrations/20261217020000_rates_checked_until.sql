-- No shift is posted beyond the date our rates are in for (Audit 05; owner,
-- 16/12/2026). A shift is priced with the rate card in force on its date,
-- and a booking keeps those rates, so a shift after 30 June posted before
-- the award's rates from 1 July are in would be paid at the old ones. The
-- `rates_checked_until` setting says how far the rates go; our team moves
-- it each June, once Admin → Rates has the new rates. post_job() is as
-- before, with that check added.

create function public.setting_date(p_key text, p_default date)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select (s.value #>> '{}')::date from public.settings s where s.key = p_key), p_default);
$$;

create or replace function public.post_job(p_job_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  j public.jobs;
  b public.businesses;
  v_state text;
  v_until date;
begin
  select * into j from public.jobs where id = p_job_id for update;
  if not found or not public.is_business_manager(j.business_id) then
    raise exception 'Only an owner or manager of the business can post work'
      using errcode = 'insufficient_privilege';
  end if;
  if j.status <> 'draft' or j.archived_at is not null then
    raise exception 'This job has already been posted' using errcode = 'check_violation';
  end if;

  select * into b from public.businesses where id = j.business_id;
  if b.status <> 'approved' or not b.account_terms_approved then
    raise exception 'The business can''t post work yet' using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from public.agreements a
    where a.kind = 'labour_hire_services' and a.is_current and a.jurisdiction is null
      and not exists (
        select 1 from public.agreement_acceptances aa
        where aa.agreement_id = a.id and aa.business_id = b.id
      )
  ) then
    raise exception 'The current Labour Hire Services Agreement hasn''t been accepted'
      using errcode = 'check_violation';
  end if;

  select s.state into v_state from public.sites s
  where s.id = j.site_id and s.business_id = j.business_id and s.archived_at is null;
  if v_state is null then
    raise exception 'Choose a site' using errcode = 'check_violation';
  end if;
  if public.state_blocked(v_state) then
    raise exception 'We can''t place workers in % yet', v_state using errcode = 'check_violation';
  end if;
  if not exists (
    select 1 from public.categories c
    where c.id = j.category_id and c.active and c.archived_at is null
  ) then
    raise exception 'Choose a work type' using errcode = 'check_violation';
  end if;

  if not exists (select 1 from public.shifts s where s.job_id = j.id) then
    raise exception 'Add at least one shift' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.shifts s where s.job_id = j.id and s.starts_at <= now()) then
    raise exception 'A shift has already started' using errcode = 'check_violation';
  end if;
  -- Each shift's date at its site, as it's priced.
  v_until := public.setting_date('rates_checked_until', date '2027-06-30');
  if exists (
    select 1 from public.shifts s
    where s.job_id = j.id
      and (s.starts_at at time zone public.state_time_zone(v_state))::date > v_until
  ) then
    raise exception 'Shifts after % can''t be posted yet: the award''s new pay rates aren''t in our prices yet. Choose dates up to %, or keep this draft and post it once they are',
      to_char(v_until, 'DD/MM/YYYY'), to_char(v_until, 'DD/MM/YYYY')
      using errcode = 'check_violation';
  end if;

  -- The hazard section must be complete; "no known hazards" is a valid answer.
  if j.no_known_hazards = exists (select 1 from public.job_hazards h where h.job_id = j.id) then
    raise exception 'Complete the hazards section' using errcode = 'check_violation';
  end if;
  if not j.no_known_hazards and btrim(j.hazard_controls) = '' then
    raise exception 'Describe the controls in place' using errcode = 'check_violation';
  end if;

  update public.jobs
  set status = 'posted', posted_at = now(), posted_by = (select auth.uid()),
      steps = array['what', 'when', 'needs', 'safety', 'review']
  where id = j.id;
end;
$$;
