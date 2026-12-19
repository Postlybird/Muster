-- Codex's review of the follow-up (73): a message for someone at a business
-- about its work or its account can wait (quiet hours, a retry), and by the
-- time it goes they may have left the team, become a supervisor or closed
-- their account. It now remembers the business, so just before it goes the
-- server checks they're still an owner or manager there; if not, it's
-- withdrawn and goes to the business's owners instead.

alter table public.notifications
  add column business_id uuid references public.businesses (id);

alter table public.notifications
  drop constraint notifications_withdrawn_reason_check,
  add constraint notifications_withdrawn_reason_check
    check (withdrawn_reason in (
      'account_closed', 'booking_ended', 'offer_closed', 'job_changed', 'left_business'
    ));
