# What the tests cover

Every push to GitHub runs the checks in `.github/workflows/ci.yml`:

- **Unit tests** (`npm test`): the business rules in `src/domain/` and the
  helpers in `src/lib/`, such as eligibility, pay and bill, hours, expiry,
  reliability, pay runs and notifications.
- **Database tests** (`npm run test:db`, in `supabase/tests/database/`): who
  can see and change what, and the database functions that post, book,
  cancel, clock, approve and pay.
- **Browser tests** (`npm run test:e2e`, in `e2e/`): people using the app, at
  phone and desktop sizes, including accessibility checks (WCAG 2.1 AA).
- **The Phase 1 acceptance run** (`npm run test:acceptance`), described
  below.

The browser tests start the site themselves: `npm run dev`, or, with
`CI=1` (as on GitHub), `npm run start` on the last build, retrying a failed
test once. `PORT` changes the port (3000), and `E2E_BASE_URL` runs them
against a site that's already running instead.

## The core flows (brief §4 to §7)

| Flow                        | Browser tests                                                                                                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Moving between pages        | `navigation` (the loading bar while the next page loads)                                                                                                                 |
| Signing in and registering  | `auth` (registering from the home page, emailed codes only, the email link, wrong codes, who can open what), `notifications` (a sign-in link opened where someone's signed in asks them to sign out first, and a code typed there signs them out first), `public` (the phone menu's Sign in and Register), `demo`, `admin-mfa` |
| Before we open for shifts   | `launch-notice` (the notice on every page and the sign-up pages, what workers hear straight after signing up and businesses on their dashboard, and the email to everyone once we're open, with how many really went) |
| 4.1 Worker onboarding       | `worker-onboarding` (registering, the quick sign-up, shifts near them before they're checked, getting ready to work through to submitted, the emailed Fair Work statements, rejected checks, profile and availability), `admin-verification` (checks, activation, rejections, VEVO) |
| 4.2 Business onboarding     | `business-onboarding` (registering to submitted on one screen, the alert to our team, the first shift and site while we check them, ABNs we can't use), `admin-businesses` (approval, account terms, cancelled ABNs), `business-account` (sites, team and roles, an invite that can't be emailed, agreement) |
| 4.3 Posting work            | `post-work` (cost before posting, posting again from the dashboard, templates, favourites' head start, urgent call-outs, who can post, no shifts after the date our rates are in for), `callouts` (making open work a call-out, accepting from the text, counting only the workers it reached, the 20-minute alert, one that starts unfilled, the loading shown against each shift whose pay includes it), `state-tickets` (each state's own working with children check for workers and for work)                                               |
| 4.4 Filling work            | `find-shifts` (what workers see, without the address), `bookings` (picking applicants, notes with applications, first in, workers the business has had before ranking higher, a first applicant's email that couldn't be saved going at the next check, and one no longer true when it's due not going), `reminders`, `overtime` (overtime from a worker's other shifts: shown before picking, held back from first-in shifts unless allowed, and charged to the later booking; 10 hours between shifts: a business can't book a worker closer and is told why, and a shift that ran late raises a matter for our team, then the next shift is paid the short rest rate, which the business isn't charged, and loses it at once if the earlier hours are corrected or found not worked, even in the next week), `admin-queues` (a worker whose visa limits their hours is booked, and admins are asked to check)                                                                        |
| 4.5 Cancellations, no-shows | `cancellations` (worker and business cancellations, the business's reason for the worker, each day with its own, holds after no-shows)                                                                                                            |
| 4.6 On the day              | `on-the-day` (clocking in and out on site, without signal, with a reason once back online, on a shared phone, kept for its worker when someone else signs in on a page left open, which then takes no new taps and hides itself, as does one that can't tell who's signed in, coming back once they sign in again, a page away a while refreshing once there's signal, a typed reason kept when the phone can't save it, sent again without a tap, answered after the shift, a late clock-out telling the worker and the next business what start gives the rest, safety reports, arrivals), `timesheets` (approving, changing, queries, auto-approval, missed clock-outs, our team's hours to check, each worker's pay at each rate with overtime, the meal allowance for more than 2 hours of overtime)                  |
| 4.7 Ratings and reliability | `ratings` (rating each other, favourites, blocks), `worker-profiles` (what a business sees of a worker, and who can see it)                                                                                                                                    |
| 4.8 Pay and billing         | `pay-runs` (the weekly run, issuing only the lines an admin checked, pay held up and why, each held timesheet listed with a link, with the run day's email, catch-up runs, payroll file, hours dated by the day they started, invoices with a row per rate, the job and PO numbers and the award, an invoice that couldn't be emailed and the morning resend for what's left after a credit, overdue reminders, credit notes and a second press of one, the sales and GST report), `admin-rates` (rate cards with their award rules, allowances and the rate types priced without super, bill rules, public holidays), `admin-rate-calculator` (splitting a shift, award overtime on a long weekday)                                                                                          |
| 4.9 Compliance              | `compliance` (ticket warnings and expiry, bookings at risk, VEVO re-checks), `admin-agreements-licences`, `admin-reports` (audit log)                                                |
| 5 Notifications             | `notifications` (push instead of emails, in a browser and on the phone app, a reminder's push notification without the address, signing out takes the device off, and opening the app takes off anyone else's, preferences, quiet hours, a held reminder for a cancelled shift, a busy email service, editing templates), `launch-notice` (unsent messages and trying one again), `outbox`                                                                                       |
| 6 Admin console             | `admin-lists` (workers, businesses, shift board), `admin-queues`, `admin-reports` (reports, dashboard), `admin-catalogues`, `admin-settings`                                         |
| 7 Public pages              | `public` (what the home page says, a box for each kind of work people can book, pressing one showing its example job without leaving the page, the pictures of the app labelled as examples, the old industry addresses leading to the boxes, both ways in and the line for workers without scrolling from a 320 × 568 phone up, the phone menu leaving the page where it is, no page promising a fixed price or giving only one way a call-out is filled (the privacy page waits for the owner's OK), the footer's links, Sydney only, and every public page read as a search engine reads it, with the demo unlisted), `restoration-off` (restoration paused as `docs/launch.md` says, gone from the home page and the questions with no broken link, and first again once it's back), `a11y`. Which rate card the pay on the website comes from (`src/server/industries.test.ts`), and which work the boxes and examples show (`src/config/example-jobs.test.ts`), are unit tested |
| The app stores' reviewers (owner 14/11/2026) | `app-review` (the fixed code only while switched on, no emailed code, an unchecked worker, ten wrong codes switch it off) |
| Deleting an account (store apps, owner 14/11/2026) | `delete-account` (a worker and a business user delete theirs and can't sign in again, booked shifts cancelled first, the only owner warned the business closes, a message held for later not sent after, the website's page on how) |

## Pay across a worker's shifts (Codex's second check, 15/12/2026)

Most of the money rules are tested below the browser, where every minute and
cent can be checked:

- `src/domain/pay.test.ts`: a worker's day and week carried from shift to
  shift (ordinary hours, overtime and its later rate, Saturday's later rate),
  once-a-day allowances by name, and a part minute paid as a whole one.
- `src/domain/overtime.test.ts`: which earlier shifts count (booked before,
  in booking order, the same week), earlier shifts on another rate card read
  both ways, Codex's examples worked through to the cent, and the overtime
  notes.
- `src/domain/timesheets.test.ts`: costing with the higher reading, minutes
  worked, and hours typed for a night shift read nearest the rostered start.
- `supabase/tests/database/39_worker_hours.test.sql`: rejected hours count
  as none, each booking keeps its own daily limit, and the pay run holds
  hours that wait on the worker's earlier-booked ones.
- `supabase/tests/database/40_whole_minutes.test.sql`: timesheets kept in
  whole minutes, rounded in the worker's favour.

The award decisions of 16/12/2026 are tested the same way: overtime past
midnight, allowances on overtime and for each hour paid in
`src/domain/pay.test.ts` and `src/domain/timesheets.test.ts`; the rest
between shifts in `src/domain/rest.test.ts`,
`src/domain/eligibility.test.ts`, `src/domain/bookings.test.ts` and
`supabase/tests/database/41_rest_between_shifts.test.sql` (booking refuses a
shift too close to another, and says why).

Codex's re-check (16/12/2026) added: the finish rounded up to its minute
(`src/domain/pay.test.ts`, `src/domain/timesheets.test.ts`,
`40_whole_minutes.test.sql`), a Friday night shift's Saturday hours
counting towards that Saturday and the note for a higher rate
(`src/domain/overtime.test.ts`, `src/lib/overtime-format.test.ts`), and
the key that stops an invoice being emailed twice
(`src/adapters/email/resend.test.ts`).

## Sign-in and our team's controls (Codex's third check, 16/12/2026)

- `e2e/admin-mfa.spec.ts`: another admin resets a lost authenticator app;
  it's in the audit log, and the next sign-in sets the app up again.
- `src/app/admin/team/actions.test.ts`: the reset is recorded before the
  app is removed, nothing changes if it can't be, and a reset that doesn't
  finish is recorded too.
- `src/lib/authenticator.test.ts`: a lookup that failed reads "Couldn't
  check", never "Not set up".
- `e2e/app-review.spec.ts`: a reviewer who deletes the review account is
  told it was deleted, and saving the setting again opens it.
- `src/server/app-review.test.ts`: the reviewers' code (right, wrong, the
  tenth wrong, a failure on our side, a deleted account) and getting their
  account ready (each step checked, safe to run again); logs never hold
  the code.
- `e2e/id-files.spec.ts`: a new ID file that doesn't upload (refused,
  dropped, or not a photo or PDF) keeps the earlier one on screen, and
  that's what's saved; trying again saves the new one; our team sees the
  saved one, and checking it deletes every ID file, including ones replaced
  or never saved. The same for a citizen's document.
- `e2e/delete-account.spec.ts`: ID not yet checked goes with the account.
- `e2e/auth.spec.ts`: with a slow connection, the email (and registering,
  the other details) can't change while the code is sent, a double tap
  sends one request, and a new code goes to the same address; a different
  email starts again.

## Everything else (Codex's fourth check, 16/12/2026)

- `supabase/tests/database/42_create_business.test.sql`: a business and its
  owner are saved together, neither when the owner can't be, and only the
  server can do it.
- `src/server/notifications.test.ts` and `e2e/delete-account.spec.ts`: a
  message held for quiet hours isn't sent to someone who has deleted their
  account since.
- `e2e/business-account.spec.ts`: an invite whose email doesn't go (the
  demo email service can't deliver to a `.invalid` address) says so, and is
  kept; sending it again says so too.
- `src/lib/live-setup.test.ts`: the live site won't build with the demo's
  ABN lookup switched on.
- `e2e/public.spec.ts`: the security headers on every page.
- `src/server/reminders.test.ts`: the two-hour reminder says "today" only
  for a shift that day.
- `e2e/business-account.spec.ts`: the address search shows only results
  for what's in the box now, and says when it can't search.
- `e2e/post-work.spec.ts`: a call-out's review step says how it will be
  filled, first in or picked.
- `src/server/notifications.test.ts`: a message a service was busy for is
  tried again and sent once; one that can never go is given up; one cut off
  part-way is tried again with the same email key; with an email service
  that fails a third of the time, 30 messages each arrive exactly once; a
  booking message whose booking ended, a call-out offer whose shift filled
  and anything to a closed account are withdrawn; a text is sent at most
  once; a lookup of our team that fails is asked again, then logged.
- `src/domain/notifications.test.ts`, `src/lib/pacer.test.ts` and
  `src/adapters/email/resend.test.ts`: when to try again and when to stop,
  and keeping under Resend's 10 a second (30 emails at once all get through
  a stand-in that refuses more).
- `src/server/callouts.test.ts`: a call-out alert that couldn't reach
  everyone is flagged again.
- `supabase/tests/database/43_reliable_messages.test.sql`: the job picks up
  due messages, urgent first, one sender at a time, and again once a claim
  runs out; only the server can.
- `e2e/notifications.spec.ts`: a reminder held overnight isn't sent once
  the business cancels the shift, and the cancellation is; an email the
  service was too busy for (the demo's `@busy.invalid` addresses) is sent
  once it's free, and only once.
- `supabase/tests/database/24_callouts.test.sql` and
  `44_honest_results.test.sql`: a call-out's reach counts only workers whose
  offer was delivered (30 of 35 offered, with 5 still waiting), the same in
  the "not filled" alert; only our team can try a message again, and only
  one that was given up.
- `e2e/callouts.spec.ts`: "Sent to" leaves out a worker whose offer
  couldn't be delivered (it fails on the old count).
- `e2e/launch-notice.spec.ts`: "Email everyone that we're open" with one
  address too busy and one refused says how many went, are waiting and
  couldn't be sent, here and in Settings; our team sees why in Unsent
  messages, puts the address right and tries again.
- `e2e/bookings.spec.ts`: a worker's rank among applicants counts their
  shifts with the business with the hours approved (it fails on the old
  code, which counted none).
- `e2e/matching.spec.ts`: matching a job with 1,200 matches again, and a
  worker with 1,100 past shifts, keeps when each worker was told (both fail
  on the old code, which read 1,000).
- `e2e/notifications.spec.ts`: a worker with 70 unread messages opens the
  inbox and the unread number clears (it fails on the old code, which left
  20); older messages are behind "Show older messages".
- `e2e/worker-onboarding.spec.ts`: a blocked-out date's fields can't be
  typed in while it saves, and each weekly availability time is named with
  its day and read out with the day's error (both fail on the old code).
- `e2e/phone-widths.spec.ts`: the main worker screens at 320, 375, 390, 430
  and 768 pixels wide, with a long name, business name and address: nothing
  scrolls sideways, and at the end of each page the bottom tabs cover
  nothing.

## ChatGPT's re-check of the four checks (17/12/2026)

- `supabase/tests/database/45_id_file_deletion.test.sql`: which ID files
  are due: a checked worker's, ones replaced or never saved after a day, a
  deleted account's at once, and an unfinished sign-up's 90 days after
  upload; a file a check is waiting for stays, as do photos and other
  tickets. Once they're deleted, each record says so, an unfinished sign-up
  has the step to do again, and their police certificate comes off their
  tickets. Only the server can list them, and only our team sees how many
  are waiting.
- `src/server/id-files.test.ts`: deleting in batches; a file Storage
  doesn't delete is counted as still waiting; a list that fails deletes
  nothing.
- `src/app/admin/workers/[id]/actions.test.ts`: our team's decision is
  saved before the files are deleted, nothing is deleted if it isn't saved,
  and the message says when a file couldn't be deleted yet.
- `e2e/id-files.spec.ts`: an unfinished sign-up whose ID photos were
  deleted is told why and asked for them again.
- `e2e/delete-account.spec.ts`: a deleted account's files left behind go
  with the hourly job, and our team's dashboard shows them until then.
- `src/server/matching.test.ts`: one call-out offer per worker, and a
  worker is marked told only once their message is saved.
- `src/server/callouts.test.ts`: the call-out job offers open call-outs
  again before it alerts anyone, and still alerts if that fails.
- `src/server/reminders.test.ts`: each reminder has a key, and one that
  couldn't be saved is left for the next run.
- `e2e/callouts.spec.ts`: a call-out offer that was never saved goes out at
  the next check, once, and not to a worker who applied for the shift.
- `src/server/notifications.test.ts` and `e2e/notifications.spec.ts`: a
  booking confirmation that waited overnight names only the shifts still
  booked when it goes, in the app too.
- `src/domain/pay-runs.test.ts`: which invoices are still to make or
  email; a paid or credited one isn't emailed late.
- `src/server/email-once.test.ts`: an email that went is recorded, asking
  again if the database doesn't answer, and keeps its claim if it never
  does; one that didn't go lets its claim go.
- `e2e/pay-runs.spec.ts`: an invoice that couldn't be emailed when the week
  was run: the page doesn't say "Done", says how many haven't gone, and the
  dashboard counts them; once the address is put right, the morning job
  emails it.
- `supabase/tests/database/07_jobs.test.sql`: a shift after the date our
  rates are in for can't be posted.
- `e2e/post-work.spec.ts`: a draft with a shift after that date says why it
  can't be posted, and posts once the date covers its shift;
  `e2e/admin-settings.spec.ts`: our team moves the date.
- `supabase/tests/database/46_catch_up_pay_runs.test.sql`: a catch-up comes
  only after the week's own run and before a later week's; a week can have
  more than one; nothing is paid twice; and the site version before
  catch-ups still runs a week. `src/domain/pay-runs.test.ts`: the date to
  pay it by.
- `e2e/pay-runs.spec.ts`: hours held when the week is run: the page and the
  run day's email still say so after the run; once they can be paid, the
  dashboard asks for a catch-up, which is issued with its own invoice and
  payroll file holding only them.
- `src/server/launch.test.ts`: "Email everyone that we're open" counts as
  told only people whose message was saved; anyone else is still to tell,
  and the press says how many.
- `src/server/reminders.test.ts`: the day-before reminder, headed "Upcoming
  shift", goes for tomorrow's shift but not for one later the same day.
- `src/app/admin/team/actions.test.ts` and `e2e/admin-mfa.spec.ts`: an
  authenticator reset logs "Reset started", then "Reset finished"; if that
  can't be logged, the admin is told.
- `supabase/tests/database/47_codex_review_fixes.test.sql`: booking and
  deleting an account take their turn for the worker first; pay waits for the hours of the worker's
  shift the evening before, or the Sunday of the week before, even if
  booked later, but not for one that couldn't have finished within the
  rest, nor with the rest setting at 0; work made a call-out loses its old prices, so
  nobody can be booked until it's priced again; a call-out starting within
  10 minutes is flagged, one starting later isn't yet; the same credit
  note can't be issued twice within 10 minutes, but another reason can.
- `src/server/matching.test.ts` and `src/server/callouts.test.ts`: the
  five-minute job prices posted work that has an open shift with no price,
  and goes on if one can't be priced.
- `e2e/pay-runs.spec.ts`: an invoice credited before its email went is
  emailed the next morning for what's left, with its GST; issuing the same
  credit note again says it has just been issued, and makes no second one.
- `e2e/on-the-day.spec.ts`: with no signal and no location, a worker clocks
  in, then out; both wait on the phone, and once it's back online each asks
  why and is sent with the time it happened.
- `e2e/notifications.spec.ts`: a worker turns notifications on and signs
  out, which takes the device off their account; the next person signed in
  on it sees notifications off.
- `src/server/reminders.test.ts` and `src/server/booking-notices.test.ts`:
  reminders, and the business's first-applicant and all-booked emails, are
  saved with a key before they're marked as sent; one that couldn't be
  saved is left unmarked for the next try, and one marked isn't made again.
- `supabase/tests/database/48_codex_recheck_fixes.test.sql` (Codex
  re-check): a booking holds the shift's price, and one whose price goes
  before its terms are copied is refused, with nothing booked; a call-out
  priced without its loading, or ordinary work priced with it, can't be
  booked; pay waits for a queried shift that started 24 hours before but
  could have run into the rest, and not for one that couldn't; a call-out
  posted after the last check before its start is flagged at the next. Each
  fails against the earlier code. Two real database connections at once
  (not kept as a test, as pgTAP has one): a booking holding the price makes
  a call-out wait and keeps the price it was made at; a call-out first makes
  the booking wait and then say "not ready"; pricing again waits for a
  booking.
- `src/domain/pay-runs.test.ts` and `src/server/email-once.test.ts`: an
  invoice's emails ask for what's left after its credit notes, with the GST
  left, and nothing once it's paid or credited in full; an email that
  shouldn't go after all lets its claim go and records nothing.
- `src/lib/clock-queue.test.ts` (Codex re-check): only the signed-in
  worker's saved clock-ins are sent, and ones saved before we noted whose;
  a clock-out waits behind a clock-in that needs a reason or couldn't go;
  one that couldn't go on our side is kept and tried again; without signal
  everything stays; a run with nothing to do doesn't stop the next; one
  run at a time, going again for one saved meanwhile; anything else stored
  there is left out; and one the phone can't take off once it's gone isn't
  sent again.
- `src/lib/this-device.test.ts`: a sign-out reads the cookie's device and
  the page's list, at most three, and ignores anything else.
- `e2e/on-the-day.spec.ts` (Codex re-check): a clock-in saved on a shared
  phone is left alone while another worker uses their own shift on it, and
  goes, with its time, once its worker signs in again; one whose sends
  don't reach us is sent half a minute later without another tap; a
  clock-out saved at the finish is sent from another page 12 and a half
  hours later, the server asks why, the page says so, and the shift's page
  takes the reason and sends it. Each fails against the earlier code.
- `e2e/notifications.spec.ts`: signing out without the cookie that says
  which device this is still takes it off the account, as the page sends
  it (fails against the earlier code).
- `supabase/tests/database/49_codex_recheck_stage3.test.sql` (Codex
  re-check): the five-minute job finds a first applicant, or work fully
  booked, whose email wasn't saved, but not once it's sent, for a withdrawn
  application, a shift that's started or one still open; only the service
  role can ask; each of a worker's shifts says whether its pay includes the
  call-out loading from the booking's own terms, or for an application from
  the price; workers can still read their shifts. Each fails against a
  wrong version of the function.
- `src/server/callouts.test.ts` and `src/server/booking-notices.test.ts`
  (Codex re-check): the five-minute job sends each email that's due with
  its key and marks it once saved, and goes on to the call-out alerts if
  it can't.
- `e2e/bookings.spec.ts` (Codex re-check): a first applicant whose email
  couldn't be saved at the time is emailed at the next five-minute check,
  once. `e2e/callouts.spec.ts`: a worker who accepts a call-out is told
  their pay includes its loading, and one booked before the work became a
  call-out isn't. Each fails against the earlier code.
- `src/domain/notifications.test.ts` (Codex targeted re-check): a
  reminder's push notification and app message leave out the sentences
  with the address and who to report to, however an admin words them; its
  email keeps them (fails against the earlier code).
  `e2e/reminders.spec.ts` and `e2e/notifications.spec.ts` check the same
  in the messages a worker gets.
- `src/lib/clock-queue.test.ts` (targeted re-check): when someone else is
  signed in now, a saved clock stays on the phone untouched and the page
  refreshes; one the phone can't take off once it's gone is sent once, even
  with the tab left open; saved clocks are kept however old, each for its
  own worker. `src/lib/my-shifts.test.ts`: where two shifts' clock times
  overlap (day shifts on following days, night shifts, and across the
  change to daylight saving), the later shift is the one to clock. Each
  fails against the earlier code.
- `src/server/notifications.test.ts` (targeted re-check): the business's
  all-booked email goes only while every shift is still booked, and again
  once it is; it isn't sent when its first shift won't go ahead; a first
  applicant's email goes only while someone's still applied; one that
  isn't sent lets its key and its job's mark go. Each fails against the
  earlier code. `src/server/booking-notices.test.ts`: the all-booked email
  names the first booked shift still to come, and isn't made once they've
  all started.
- `e2e/on-the-day.spec.ts` (targeted re-check): a page left open after
  someone else signs in on the phone keeps its worker's clock-in there, and
  it goes once, with its time, when they sign in again.
  `e2e/notifications.spec.ts`: someone's sign-in link opened where another
  person is signed in asks whether to carry on as them or sign out first,
  and signing out takes their device off. `e2e/bookings.spec.ts`: a first
  applicant's email that's no longer true when it's due isn't sent, and its
  job can be emailed again.
- `supabase/tests/database/50_codex_targeted_stage2.test.sql` (targeted
  re-check, Stage 2): a shift that started before its work became a
  call-out isn't flagged as one; the alert is about the call-out shift, not
  an earlier one still open; a call-out posted just before it started is
  the shift flagged. Fails against the earlier check.
- `src/server/booking-notices.test.ts` (Stage 2): the late call-out alert
  names the shift the check found and how many more workers it needs, says
  once it has started that workers can't take it, and tells no one once the
  shift has filled. `src/server/matching.test.ts`: a call-out isn't offered
  until its saved price includes the loading. Each fails against the
  earlier code.
- `e2e/callouts.spec.ts` (Stage 2): a call-out that starts unfilled tells
  the business workers can't accept it now, and gives our team the
  business's details; on a job with an ordinary booking and a call-out
  shift, only the call-out shift's amount says it includes the loading.
- `e2e/overtime.spec.ts` (Stage 3): a Monday paid the short rest top-up
  after Sunday's late finish loses it as soon as our team corrects
  Sunday's hours, or finds Sunday wasn't worked, though Monday is in the
  next pay week (fails against the earlier code). `e2e/pay-runs.spec.ts`:
  Pay runs lists each held timesheet with the worker and the day, linking
  to its hours.
- `supabase/tests/database/51_pay_hold_week_range.test.sql` (Codex's
  re-check of findings 27 to 39, Stage 1): a worker's Friday waits while
  their earlier-booked Sunday-night hours, clocked in after midnight so
  they start in the next week, are queried, as a correction could move
  them back into Friday's week; it goes once they're settled. Fails
  against the earlier rule. `src/lib/timesheet-costing.test.ts`: costing
  covers every week such hours could be in.
- `src/domain/notifications.test.ts` (the same Stage 1): what someone
  wrote (a business's note, our team's reason) stays out of push
  notifications, the app's list and headings, and the email keeps it; a
  heading can't use the address, the contact or what someone wrote; a
  placeholder split over two lines isn't filled.
  `src/app/admin/workers/[id]/actions.test.ts`: a turned-down document's
  message opens the step to upload it again.
- `e2e/notifications.spec.ts` (the same Stage 1): a code typed while
  someone else is signed in on the device signs them out first and takes
  the device off their account (fails against the earlier code).
  `e2e/on-the-day.spec.ts`: a tap on a page left open after someone else
  signs in, or after the worker signs out in another tab, isn't taken,
  without signal or with it (each fails against the earlier code); a reason
  typed for a clock-in the phone can't keep stays on screen to try again.
  `src/lib/signed-in-as.test.ts`: who's signed in is read from the sign-in
  cookie, also when it's split into parts; nobody without one; and a cookie
  that can't be read doesn't stop the tap. `e2e/admin-queues.spec.ts`: taking a worker off
  a shift leaves our team's reason off their phone's screen, emails it,
  and their shift's page gives it.
- `supabase/tests/database/52_paid_costs_and_recosting.test.sql` (Codex's
  re-check of findings 27 to 39, Stage 2): a costing written after the
  hours were paid leaves the run's costing as it was; a costing that read
  the hours before the one saved is skipped, and a newer one is saved; the
  timesheets job costs a worker's hours again after another of their
  shifts nearby changes, but not paid hours, cancelled bookings or shifts
  further away. Fails against the earlier code.
- `src/app/admin/timesheets/[id]/actions.test.ts` (the same Stage 2):
  settling queried hours costs them, then tells both sides, and still tells
  them when costing fails. `src/lib/clock-queue.test.ts`: a saved clock-in
  the server wants a reason for, which the phone can't save, is asked about
  in the tab and sent once answered, the rest going meanwhile, and saved
  once the phone can. Each fails against the earlier code.
- `e2e/overtime.spec.ts` (the same Stage 2): settling a query as "They
  didn't work" tells the worker and the business once each, and the
  timesheets job takes the top-up off the next shift if a costing missed
  it (fails against the earlier job). `e2e/on-the-day.spec.ts`: with the
  phone unable to save anything, a saved clock-in's reason is asked for on
  the page, which says to keep it open, and the clock-in goes once
  answered.
- `supabase/tests/database/53_cancellation_reasons_private.test.sql`: the
  business's owner and site supervisor see its bookings and that they were
  cancelled, but can't read why, by column, whole row or the workers'
  function; a worker reads the reasons on their own bookings only; and
  signed-in people can read every other column of a booking, so a new
  column can't be left without its grant. Fails against the earlier rules.
  `e2e/admin-queues.spec.ts` checks the worker's shift page still gives our
  team's reason.
- `supabase/tests/database/54_clock_in_position_private.test.sql`: a worker
  clocks in away from the site with a reason; the business's owner and site
  supervisor see the clock-in, how far away it was and why, but can't read
  where the phone was, by column or whole row, and nor can the worker; the
  position is still saved; and signed-in people can read every other column
  of a clock-in, so a new column can't be left without its grant. Fails
  against the earlier rules.
- `e2e/pay-runs.spec.ts` (Codex's focused re-check, Stage 1): hours
  corrected into a week that's been paid leave the run as it was, and our
  team gets one "Paid hours owed more" matter and email with the amount,
  which costing again doesn't repeat; the amount is what the paid shift
  pays once it's no longer paid. With a paid shift's costing gone, the
  payroll file isn't made (409).
- `supabase/tests/database/55_worker_photos_private.test.sql` (the same
  Stage 1): the photo store takes only JPEGs; a business connected to the
  worker reads only their current photo, before and after they change it,
  and another business none; the worker still reads their own; and photos
  replaced or never saved are due for deleting a day after upload, the
  current one never. `e2e/id-files.spec.ts`: a photo the browser can't
  redraw isn't uploaded, one it can goes up as a JPEG, and the store turns
  away anything else. `e2e/worker-profiles.spec.ts`: the business still
  sees an applicant's current photo.
- `e2e/on-the-day.spec.ts` (the same Stage 1): a tap the server turns away
  as someone else's isn't kept when the phone can't read who's signed in
  (fails against the earlier code).
- `supabase/tests/database/56_release_device.test.sql` (Codex's focused
  re-check, Stage 3): a signed-in person takes a push subscription or app
  token that's someone else's off their account, but not their own, and
  nobody signed out can; devices it isn't given stay. `e2e/notifications.spec.ts`:
  a browser whose notifications were turned on for one person, who then
  lost their session without signing out, stops getting them once the next
  person opens the app, and the first person's other devices stay (fails
  against the earlier code).
- `e2e/on-the-day.spec.ts` (the same Stage 3): a page left open hides itself
  once someone else signs in, and loads theirs once there's signal, or once
  its worker signs out on another tab, offering to sign in again; a tap in
  the moment before isn't taken either way. A shift page away more than 10
  minutes without signal refreshes once there's signal, holding its button
  meanwhile, and the button names the shift's day (fails against the
  earlier code).
- `e2e/timesheets.spec.ts` (the same Stage 3): the queues page says who
  couldn't be told an hours query was settled; unit tests make each message
  fail in turn (`src/server/timesheet-notices.test.ts`).
- `supabase/tests/database/09_bookings.test.sql` (the same Stage 3): a
  business's applicants come best match first, without the match score.
  `e2e/cancellations.spec.ts`: a worker whose shift the business cancels
  gets the business's reason in their email and on the shift's page, but
  not in the short version the phone's lock screen and the app's list show.
- `src/server/notifications.test.ts` (Codex's follow-up review): a message
  to a closed account isn't counted as saved, and a job's messages go to
  whoever posted it while they're an owner or manager there, otherwise to
  the business's owners, each with their own key, and to nobody if the
  team can't be looked up (fails against the earlier code). The booking and
  timesheet notices' tests check each message goes to the job's contact.
- `src/lib/my-shifts.test.ts` and `e2e/cancellations.spec.ts` (the same
  review): bookings cancelled on different days for different reasons show
  each day with its own reason (fails against the earlier code).
- `e2e/notifications.spec.ts` (the same review): a device check that can't
  get through is tried again once there's signal, and the person signed in
  can then turn notifications on for themselves; a tab someone used before
  checks the device again when they're back, so notifications turned on
  meanwhile for someone else come off that person's account (fails against
  the earlier code).
- `e2e/on-the-day.spec.ts` (the same review): a page that can't tell who's
  signed in hides itself and offers to sign in again, and a tap the server
  turns away isn't kept; a page hidden after signing out comes back once
  they sign in again (each fails against the earlier code). The clock
  button stays greyed out until the page is ready.
- `src/domain/hours-to-check.test.ts` and `e2e/timesheets.spec.ts` (the
  same review): hours with no clock-out, typed in by hand, or starting or
  finishing more than an hour off the roster are marked, up to an hour
  either side isn't, and our team's Hours to check list shows a missed
  clock-out and hours a business entered, each linking to the hours.
- `src/domain/hours-to-check.test.ts` and `e2e/timesheets.spec.ts` (Codex's
  review of the follow-up): hours our team settled are marked "Settled by
  our team" (or "not paid" for hours found not worked), and the list shows
  an older shift's hours typed in this week.
- `e2e/cancellations.spec.ts` (the same review): cancelling late, the Cancel
  box says to ring the worker first, as their number goes from the job's
  page once it's cancelled.
- `src/server/timesheet-notices.test.ts` (the same review): hours whose
  ready-to-approve message couldn't be saved, or whose business's team
  couldn't be looked up, are put back for the next run, and each message is
  keyed by its person and hours (fails against the earlier code).
- `src/server/notifications.test.ts` (the same review): a message for
  someone who has left the business, isn't an owner or manager there now,
  or has closed their account goes to its owners instead, as it goes, and
  an owner who already has their own copy isn't sent another (fails
  against the earlier code).
- `e2e/notifications.spec.ts` (the same review): a device check that fails
  is tried again on the same page, then again after longer, until it gets
  through (fails against the earlier code).
- `e2e/on-the-day.spec.ts` (the same review): a page that can't tell who's
  signed in offers "Sign out and sign in again", which leads to signing in;
  a shift page brought back without signal after signing in again, and one
  that starts late, move on to the shift on now once there's signal, and
  the clock-in goes on that shift's booking (each fails against the earlier
  code).

## The Phase 1 acceptance run

Brief §11: Phase 1 is done when "an admin can onboard 10 workers and 3
businesses, fill 20 shifts end to end, and produce the payroll export and
invoices without editing the database by hand". `e2e/acceptance/` does
exactly that, the way people would in the app:

1. Three business owners register with their ABN, confirm the business and
   accept the agreement on one screen, then add their site. An admin approves
   each one.
2. Ten workers register with their email, do the quick sign-up (mobile,
   suburb and work), then get ready to work: photo, ID, right to work,
   tickets and paperwork. An admin checks each one's photo, right to work, ID
   and tickets, records their payroll setup and activates them.
3. The businesses post 20 shifts over six jobs for the week after next,
   some "first in" and some "I'll choose".
4. Workers accept or apply; the owners choose from the applicants. Every
   shift is filled.
5. Time moves on: the booked shifts are moved back to last week, as if
   they'd been worked. This is the only change made outside the app.
6. Each owner enters and approves the rostered hours for everyone they had.
7. An admin runs last week's pay: the payroll file has a line per worker
   per shift, and each business has an invoice with its lines and a PDF.

It runs on every push, next to the other checks (about 2 minutes on
GitHub), and locally with `npm run test:acceptance`. It works on the demo
data and can run again on the same database.
