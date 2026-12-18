-- Where a worker's phone was when they clocked in or out is for our team's
-- records only (found while checking Codex's re-check, 18/12/2026; the
-- owner's go-ahead the same day). A clock-in or clock-out keeps the phone's
-- position (lat and lng, and how accurate it was, accuracy_m) beside how far
-- that is from the site (distance_m) and whether it's within the site's
-- radius. The business's screens show only the distance and, away from the
-- site, the worker's reason; but signed-in people could read any column of a
-- clock-in they can see, so anyone at the business could ask the database
-- exactly where the worker was.
--
-- Signed-in people now read clock-ins column by column, every column but the
-- position. clock() still saves it, and it stays in the database for our
-- team to check a disputed clock-in. A new column on attendance_events needs
-- its own grant to authenticated (supabase/tests/database/54 checks).
--
-- The site version before this one never reads the position.

revoke select on public.attendance_events from authenticated;
grant select (
  id, assignment_id, kind, occurred_at, received_at, distance_m,
  inside_geofence, reason, offline, recorded_by, created_at
) on public.attendance_events to authenticated;
