-- Paid hours a worker is now owed more for (Codex focused re-check). Hours
-- changed after a pay run, a correction moving an earlier booking's hours
-- into the paid week, say, can mean a shift it paid should have paid more
-- overtime. The issued run never changes: costing works the paid hours
-- out again, and where the worker is owed more, raises a matter for our
-- team, who pay the difference as back pay.
alter table public.admin_flags drop constraint admin_flags_kind_check;
alter table public.admin_flags add constraint admin_flags_kind_check check (
  kind in (
    'no_show', 'suspension', 'possible_no_show', 'outside_site', 'safety', 'work_limit',
    'timesheet_dispute', 'booking_at_risk', 'short_rest', 'underpaid'
  )
);

-- One open at a time for a booking: costing updates it as the amount
-- changes, and two costings at once can't both raise one.
create unique index admin_flags_underpaid_open_idx on public.admin_flags (assignment_id)
  where kind = 'underpaid' and status = 'open';
