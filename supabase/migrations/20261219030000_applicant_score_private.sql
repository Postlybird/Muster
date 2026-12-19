-- The applicant list keeps its order, best match first, but no longer
-- sends the business each worker's match score (Codex focused re-check,
-- 19/12/2026). The score is ours for ordering: it weighs things the
-- business doesn't otherwise see, like how far the worker lives from the
-- site, and nothing on the business's pages reads it. The list says what
-- the order is made from.
--
-- The site version before this one reads only the other columns, so it
-- works with this one.

drop function public.job_applicants(uuid);

create function public.job_applicants(p_job_id uuid)
returns table (
  worker_id uuid,
  display_name text,
  photo_path text,
  rating numeric,
  rating_count integer,
  reliability numeric,
  shifts_completed integer,
  tickets text[],
  shift_ids uuid[],
  applied_at timestamptz,
  note text,
  shifts_here integer,
  favourite boolean,
  years_experience smallint,
  level smallint
)
language sql
stable
security definer
set search_path = ''
as $$
  with job as (select j.business_id, j.category_id from public.jobs j where j.id = p_job_id)
  select
    w.id,
    coalesce(w.preferred_name, w.legal_first_name) || ' ' || left(w.legal_last_name, 1) || '.',
    case when w.photo_status = 'verified' then w.photo_path end,
    w.rating_avg, w.rating_count, w.reliability_score, w.shifts_completed,
    array(
      select distinct t.name
      from public.worker_credentials wc
      join public.credential_types t on t.id = wc.credential_type_id
      where wc.worker_id = w.id and wc.status = 'verified' and wc.archived_at is null
        and (wc.expires_on is null or wc.expires_on >= (now() at time zone 'Australia/Sydney')::date)
      order by t.name
    ),
    array_agg(a.shift_id order by s.starts_at),
    min(a.created_at),
    (array_agg(a.note order by a.updated_at desc))[1],
    (
      select count(*)::integer
      from public.timesheets t
      join public.jobs tj on tj.id = t.job_id
      where t.worker_id = w.id and tj.business_id = (select business_id from job)
        and t.status in ('approved', 'auto_approved', 'adjusted')
    ),
    exists (
      select 1 from public.favourites f
      where f.worker_id = w.id and f.business_id = (select business_id from job)
    ),
    wc.years_experience,
    wc.level
  from public.applications a
  join public.shifts s on s.id = a.shift_id
  join public.workers w on w.id = a.worker_id
  left join public.shift_matches m on m.shift_id = a.shift_id and m.worker_id = a.worker_id
  left join public.worker_categories wc
    on wc.worker_id = w.id and wc.category_id = (select category_id from job)
  where s.job_id = p_job_id and a.status = 'applied' and s.status = 'open'
    and s.starts_at > now() and public.can_see_job(p_job_id)
  group by w.id, wc.years_experience, wc.level
  order by max(m.rank_score) desc nulls last, min(a.created_at);
$$;

grant execute on function public.job_applicants(uuid) to authenticated;
