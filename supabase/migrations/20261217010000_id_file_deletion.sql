-- ID files really go (Audit 05). Our team's decision on photo ID, right to
-- work or a police certificate is saved first; then the files it covered
-- are deleted, and the record says so only once they're gone. Anything that
-- couldn't be deleted is tried again every hour by the compliance job, and
-- the dashboard shows what's still waiting. The same job deletes a closed
-- account's photos and ID files, uploads never saved, and an unfinished
-- sign-up's ID files 90 days after they were uploaded (owner, 16/12/2026;
-- privacy collection notice 1.3).

-- The files to delete now, for every worker or one: ID images, selfies,
-- citizenship evidence and police certificates (the `identity` bucket),
-- and once an account is closed, its photos too. A file stays while a
-- check is waiting for it (for an unfinished sign-up, 90 days from upload),
-- and for a day after upload while it isn't saved anywhere, as a form may
-- still be open. `p_kinds` are the kinds of file (name prefixes) our team
-- has just checked: every one of those goes now, unless a check is waiting
-- for it.
create function public.id_files_to_delete(
  p_worker_id uuid default null,
  p_kinds text[] default '{}'
)
returns table (bucket text, path text, due_at timestamptz)
language sql
stable
set search_path = ''
as $$
  with files as (
    select o.bucket_id, o.name, o.created_at, w.id as worker_id,
      w.status as worker_status, p.closed_at
    from storage.objects o
    join public.workers w on w.id::text = split_part(o.name, '/', 1)
    join public.profiles p on p.id = w.profile_id
    where o.bucket_id in ('identity', 'worker-photos')
      and (p_worker_id is null or w.id = p_worker_id)
  ),
  sorted as (
    select f.*,
      exists (
        select 1 from public.identity_checks ic
        where ic.worker_id = f.worker_id and ic.status = 'pending'
          and f.name in (ic.document_path, ic.selfie_path)
      ) or exists (
        select 1 from public.work_rights wr
        where wr.worker_id = f.worker_id and wr.status = 'pending'
          and wr.evidence_path = f.name
      ) or exists (
        select 1 from public.worker_credentials c
        where c.worker_id = f.worker_id and c.status = 'pending'
          and c.archived_at is null and c.document_path = f.name
      ) as waiting,
      exists (
        select 1 from public.identity_checks ic
        where ic.worker_id = f.worker_id
          and f.name in (ic.document_path, ic.selfie_path)
      ) or exists (
        select 1 from public.work_rights wr
        where wr.worker_id = f.worker_id and wr.evidence_path = f.name
      ) or exists (
        select 1 from public.worker_credentials c
        where c.worker_id = f.worker_id and c.document_path = f.name
      ) as saved,
      exists (
        select 1 from unnest(p_kinds) k
        where starts_with(split_part(f.name, '/', 2), k || '-')
      ) as checked_now
    from files f
  ),
  due as (
    select s.bucket_id, s.name,
      case
        when s.closed_at is not null then s.closed_at
        when s.bucket_id <> 'identity' then null
        when s.waiting then
          case when s.worker_status = 'draft' then s.created_at + interval '90 days' end
        when s.saved or s.checked_now then s.created_at
        else s.created_at + interval '1 day'
      end as due_at
    from sorted s
  )
  select d.bucket_id, d.name, d.due_at
  from due d
  where d.due_at <= now()
  order by d.due_at, d.name;
$$;

revoke execute on function public.id_files_to_delete(uuid, text[]) from public, anon, authenticated;
grant execute on function public.id_files_to_delete(uuid, text[]) to service_role;

-- Records what's gone, after the files are deleted: a saved file that no
-- longer exists comes off its record, which says when, once the check is
-- done, the account is closed or the sign-up wasn't finished. An unfinished
-- sign-up then has that step to do again, and a police certificate that was
-- waiting for its check is taken off their tickets.
create function public.finish_id_file_deletions(p_worker_id uuid default null)
returns void
language plpgsql
set search_path = ''
as $$
begin
  update public.identity_checks ic
  set document_path = case when g.document_gone then null else ic.document_path end,
    selfie_path = case when g.selfie_gone then null else ic.selfie_path end,
    images_deleted_at = now()
  from (
    select c.id,
      c.document_path is not null and not exists (
        select 1 from storage.objects o
        where o.bucket_id = 'identity' and o.name = c.document_path
      ) as document_gone,
      c.selfie_path is not null and not exists (
        select 1 from storage.objects o
        where o.bucket_id = 'identity' and o.name = c.selfie_path
      ) as selfie_gone
    from public.identity_checks c
    join public.workers w on w.id = c.worker_id
    join public.profiles p on p.id = w.profile_id
    where (p_worker_id is null or c.worker_id = p_worker_id)
      and (c.status <> 'pending' or w.status = 'draft' or p.closed_at is not null)
  ) g
  where g.id = ic.id and (g.document_gone or g.selfie_gone);

  update public.work_rights wr
  set evidence_path = null, evidence_deleted_at = now()
  from public.workers w
  join public.profiles p on p.id = w.profile_id
  where w.id = wr.worker_id
    and (p_worker_id is null or wr.worker_id = p_worker_id)
    and wr.evidence_path is not null
    and (wr.status <> 'pending' or w.status = 'draft' or p.closed_at is not null)
    and not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'identity' and o.name = wr.evidence_path
    );

  update public.worker_credentials c
  set document_path = null,
    document_deleted_at = now(),
    archived_at = case when c.status = 'pending' then coalesce(c.archived_at, now()) else c.archived_at end
  from public.credential_types t, public.workers w, public.profiles p
  where t.id = c.credential_type_id and t.kind = 'police_check'
    and w.id = c.worker_id and p.id = w.profile_id
    and (p_worker_id is null or c.worker_id = p_worker_id)
    and c.document_path is not null
    and (c.status <> 'pending' or c.archived_at is not null
      or w.status = 'draft' or p.closed_at is not null)
    and not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'identity' and o.name = c.document_path
    );

  update public.workers w
  set onboarding_steps = array_remove(w.onboarding_steps, 'identity')
  where w.status = 'draft'
    and (p_worker_id is null or w.id = p_worker_id)
    and 'identity' = any (w.onboarding_steps)
    and exists (
      select 1 from public.identity_checks ic
      where ic.worker_id = w.id and ic.status = 'pending'
        and ic.images_deleted_at is not null
        and (ic.document_path is null or ic.selfie_path is null)
    );

  update public.workers w
  set onboarding_steps = array_remove(w.onboarding_steps, 'right-to-work')
  where w.status = 'draft'
    and (p_worker_id is null or w.id = p_worker_id)
    and 'right-to-work' = any (w.onboarding_steps)
    and exists (
      select 1 from public.work_rights wr
      where wr.worker_id = w.id and wr.status = 'pending'
        and wr.basis = 'citizen' and wr.evidence_path is null
        and wr.evidence_deleted_at is not null
    );
end;
$$;

revoke execute on function public.finish_id_file_deletions(uuid) from public, anon, authenticated;
grant execute on function public.finish_id_file_deletions(uuid) to service_role;

-- For the dashboard: ID files that should have gone more than an hour ago,
-- so the hourly job couldn't delete them, and since when.
create function public.admin_id_files_waiting()
returns table (files integer, oldest timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can do that' using errcode = '42501';
  end if;
  return query
    select count(*)::integer, min(d.due_at)
    from public.id_files_to_delete() d
    where d.due_at < now() - interval '1 hour';
end;
$$;

revoke execute on function public.admin_id_files_waiting() from public, anon;
grant execute on function public.admin_id_files_waiting() to authenticated;
