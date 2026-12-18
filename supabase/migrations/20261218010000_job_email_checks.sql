-- Codex targeted re-check (32): a business's first-applicant or all-booked
-- email that's no longer true when it's due, as the applicant withdrew or a
-- booked worker cancelled while it waited for quiet hours, is withdrawn as
-- `job_changed`, and its job can be emailed again once it's true again.
alter table public.notifications
  drop constraint notifications_withdrawn_reason_check,
  add constraint notifications_withdrawn_reason_check
    check (withdrawn_reason in ('account_closed', 'booking_ended', 'offer_closed', 'job_changed'));
