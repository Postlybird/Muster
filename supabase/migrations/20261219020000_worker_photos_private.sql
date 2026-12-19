-- Workers' photos (Codex focused re-check). Businesses see a worker's photo
-- when they apply, so only a clean copy is kept: the app redraws every
-- photo as a JPEG before it uploads, which drops what phones keep in a
-- photo (where it was taken, say), and refuses one it can't redraw. The
-- store now takes only JPEGs. A business reads only the worker's current
-- photo, and the hourly compliance job deletes photos that were replaced
-- or never saved, a day after upload, as it does ID files.

update storage.buckets
set allowed_mime_types = array['image/jpeg']
where id = 'worker-photos';

-- A worker's current photo, for a business that can see the worker
-- (applied to it, or a favourite). Anything else in their folder (a photo
-- they've replaced, or one not saved yet) is no business's.
create function public.business_can_see_worker_photo(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then exists (
        select 1 from public.workers w
        where w.id = split_part(p_name, '/', 1)::uuid
          and w.photo_path = p_name
          and public.business_can_see_worker(w.id)
      )
    else false
  end;
$$;

revoke execute on function public.business_can_see_worker_photo(text) from public, anon;
grant execute on function public.business_can_see_worker_photo(text) to authenticated, service_role;

drop policy "worker photos: businesses read connected workers" on storage.objects;

create policy "worker photos: businesses read the current photo"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'worker-photos'
    and public.business_can_see_worker_photo(name)
  );

drop function public.business_can_see_worker_folder(text);

-- The files to delete now, for every worker or one: ID images, selfies,
-- citizenship evidence and police certificates (the `identity` bucket),
-- photos a worker has replaced or never saved, and once an account is
-- closed, its photos too. A file stays while a check is waiting for it
-- (for an unfinished sign-up, 90 days from upload), and for a day after
-- upload while it isn't saved anywhere, as a form may still be open.
-- `p_kinds` are the kinds of file (name prefixes) our team has just
-- checked: every one of those goes now, unless a check is waiting for it.
create or replace function public.id_files_to_delete(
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
      w.status as worker_status, p.closed_at,
      w.photo_path is not distinct from o.name as current_photo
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
        when s.bucket_id = 'worker-photos' then
          case when not s.current_photo then s.created_at + interval '1 day' end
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
