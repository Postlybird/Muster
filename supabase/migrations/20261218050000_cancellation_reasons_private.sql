-- Why a booking was cancelled is for the worker and our team only (found
-- while checking Codex's re-check, 18/12/2026; the owner's go-ahead the same
-- day). The reason on a booking is the worker's own when they cancel ("I'm
-- sick", with any note), the business's when it cancels, or our team's when
-- we take a worker off a shift or excuse a no-show. Businesses are told a
-- worker can't make it, or was taken off, never why, and the privacy notice
-- lists what businesses see of a worker; but signed-in people could read any
-- column of a booking they can see, so anyone at the business could ask the
-- database for the reason.
--
-- Signed-in people now read bookings column by column, every column but the
-- reason, and a worker reads the reasons on their own bookings through
-- my_cancellation_reasons(). A new column on assignments needs its own
-- grant to authenticated (supabase/tests/database/53 checks).
--
-- The site version before this one reads the reason only on the worker's
-- shift page, which shows nothing in its place when the read is refused.

revoke select on public.assignments from authenticated;
grant select (
  id, shift_id, worker_id, status, confirmed_at, confirmed_by,
  reminded_day_before_at, reminded_soon_at, created_at, updated_at,
  cancelled_at, cancelled_by, late_cancellation, cancellation_charge_hours,
  cancellation_pay_hours, no_show_reported_at, no_show_reported_by
) on public.assignments to authenticated;

-- The reasons on the signed-in worker's own bookings among these.
create function public.my_cancellation_reasons(p_assignment_ids uuid[])
returns table (assignment_id uuid, reason text)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.cancellation_reason
  from public.assignments a
  where a.id = any (p_assignment_ids)
    and a.worker_id = (select public.my_worker_id())
    and a.cancellation_reason is not null;
$$;
grant execute on function public.my_cancellation_reasons(uuid[]) to authenticated, service_role;
