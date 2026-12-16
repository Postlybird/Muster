-- Invoice and credit note emails are claimed before they're sent (Codex
-- audit 02), so two attempts at once (the pay run, an admin's retry and
-- the morning job) can't both email the same one. src/server/email-once.ts
-- claims, sends, then records emailed_at, or lets the claim go if sending
-- failed; a claim older than 15 minutes is an attempt that stopped part way.
alter table public.invoices add column email_claimed_at timestamptz;
alter table public.credit_notes add column email_claimed_at timestamptz;

comment on column public.invoices.email_claimed_at is
  'When an attempt to email it began; cleared if sending failed.';
comment on column public.credit_notes.email_claimed_at is
  'When an attempt to email it began; cleared if sending failed.';
