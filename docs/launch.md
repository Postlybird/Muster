# Going live

The live site runs next to the demo (owner, 03/11/2026):

- **Live:** www.shifta.com.au, its own Supabase project (`shifta-live`, Sydney) and its own Vercel project. Demo mode is off, and email, texts, address search and app notifications are real. Its database holds only the real setup (`npm run seed:reference`), never demo data.
- **Demo:** demo.shifta.com.au, the `muster-dev` project and the existing Vercel project, with demo mode on. Every change is tried here first.
- **Releases:** the live site changes only when the owner says "release". The tested commit is then pushed to the `main` branch, and `.github/workflows/live-deploy.yml` updates the live database first, then builds the live site through its Vercel deploy hook. Vercel doesn't build `main` by itself (`vercel.json`). The workflow first checks that the commit passed all three of CI's checks (lint, types and unit tests; database rules and browser tests; the Phase 1 acceptance run) and is still `main`'s latest, which is what Vercel builds; if not, it stops before changing anything. It checks `main` again just before the build, and if a newer release came in meanwhile, leaves the build to that release's run (Audit 05). For the real setup it sets `SEED_TARGET=live`, which refuses demo data, and `SEED_ALLOW_REMOTE` (as the demo's `db-deploy.yml` does), which lets the seed reach a hosted database; only the workflows set them.

The owner gets click-by-click steps for each account in chat, one at a time, and types keys into Vercel and GitHub, never into chat.

The owner said go on 16/11/2026, then brought the switch-over forward from January on 18/11/2026, to leave the demo before real shifts start: about US$45 a month (Supabase Pro US$25, Vercel Pro US$20) from switch-over day, and later Twilio's texts as they're sent (a US$20 first top-up). Texts come after the switch-over, and then only for call-outs (owner, 16/11/2026). Without Twilio the live site sends no texts: workers get app notifications or emails, and the sign-up saves their mobile without a code. The order: Resend; Cloudflare Turnstile; the ABN Lookup GUID; Google Cloud; the GitHub environment `live`; Supabase Pro with `shifta-live`; Vercel Pro with the live project; then stage 3. The paid plans come last, so their monthly charges start at the switch-over.

## Stage 2: accounts

| Service | What it's for | What we need from it |
|---|---|---|
| Twilio | Texts: mobile codes, call-outs, reminders | Account SID, auth token, and a Messaging Service whose sender is the registered sender name "Shifta" (ACMA Sender ID Register, through Twilio, with the ABN). In its messaging settings: texts to Australia only (geo permissions), and SMS pumping protection on |
| Resend | Every email, sign-in codes included | The domain shifta.com.au verified (Resend's DNS records at VentraIP, named `send`, `rsend` and `resend._domainkey`, beside Google's mail records; the SPF record on shifta.com.au itself stays Google's), an API key, and the from address (like hello@shifta.com.au) |
| Google Cloud | Address search (Places API (New)) | An API key limited to the Places API (New), with billing on, a daily cap on Places requests (Quotas) and a budget alert, so a flood of searches can't run up the bill |
| Cloudflare Turnstile | The bot check on sign-in and register | A widget for www.shifta.com.au: site key and secret key |
| ABN Lookup | Checking businesses' ABNs | The GUID from abr.business.gov.au |
| Supabase | The live database | Pro plan, in a new organisation of its own, so the demo's organisation stays free (a second project in a paid organisation adds about US$10 a month); project `shifta-live` in Sydney; its database password, secret key and project ref; an access token for GitHub |
| Vercel | The live site | Pro plan; a second project from this repository with `main` as its production branch; a deploy hook for `main` |
| Web push | App notifications | A pair of keys, made in the demo's Admin → Settings → Push notifications |
| Apple Developer Program | The App Store app (owner, 08/11/2026) | A business membership (US$99 a year, with the company's D-U-N-S number); the Team ID and an App Store Connect API key, as secrets in the GitHub environment `stores`; an Apple push key for Firebase (`docs/apps.md`) |
| Google Play Console | The Google Play app | A business account (US$25 once, with the D-U-N-S number); the upload key and a service account key for publishing, as secrets in the GitHub environment `stores`; the app signing fingerprint, in Vercel (`docs/apps.md`) |
| Firebase | The store apps' notifications | A free project; its Android and iPhone settings files, as GitHub secrets; a service account key, in Vercel (`docs/apps.md`) |

## The live Vercel project's environment variables (Production)

Checked by `next.config.ts` when it builds (`src/lib/live-setup.ts`): the build stops if any is missing.

```
NEXT_PUBLIC_SUPABASE_URL=https://<live project ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<live publishable key>
SUPABASE_SECRET_KEY=<live secret key>
NEXT_PUBLIC_SITE_URL=https://www.shifta.com.au
DEMO_MODE=false
CRON_SECRET=<a new long random string, not the demo's; also LIVE_CRON_SECRET in GitHub>
AUTH_HOOK_SECRET=<another new long random string; also LIVE_AUTH_HOOK_SECRET in GitHub>
EMAIL_PROVIDER=resend
RESEND_API_KEY=<Resend API key>
EMAIL_FROM=Shifta <hello@shifta.com.au>
# Only once texts are set up (call-outs only; until then leave these out):
# SMS_PROVIDER=twilio
# TWILIO_ACCOUNT_SID=<…>
# TWILIO_AUTH_TOKEN=<…>
# TWILIO_MESSAGING_SERVICE_SID=<…>
GEOCODER_PROVIDER=google
GOOGLE_MAPS_API_KEY=<…>
PUSH_PROVIDER=webpush
NEXT_PUBLIC_VAPID_PUBLIC_KEY=<…>
VAPID_PRIVATE_KEY=<…>
ABN_LOOKUP_GUID=<…>
NEXT_PUBLIC_TURNSTILE_SITE_KEY=<Turnstile site key>
```

Only for the app stores' reviews (`docs/apps.md`), and not checked by the build: `APP_REVIEW_EMAIL` (an address of ours that isn't anyone's sign-in, like hello+review@shifta.com.au) and `APP_REVIEW_CODE` (6 digits). The fixed code works only while an admin has switched review sign-in on.

## The GitHub environment "live"

Secrets (named `LIVE_*` so they can't be mixed up with the demo's repository secrets):

```
LIVE_SUPABASE_ACCESS_TOKEN      a token that can reach shifta-live
LIVE_SUPABASE_DB_PASSWORD
LIVE_SUPABASE_PROJECT_ID        the project ref
LIVE_SUPABASE_SECRET_KEY
LIVE_CRON_SECRET                the same as CRON_SECRET in the live Vercel project
LIVE_AUTH_HOOK_SECRET           the same as AUTH_HOOK_SECRET in the live Vercel project
LIVE_RESEND_API_KEY             Supabase only lets its email limit change with a mail server set
LIVE_TURNSTILE_SECRET_KEY       Supabase checks the bot check's token
LIVE_VERCEL_DEPLOY_HOOK         the live project's deploy hook for main
```

Variable: `LIVE_EMAIL_FROM_ADDRESS` (like hello@shifta.com.au), the address Supabase's mail server setting uses. Its name comes from `src/config/brand.ts`.

Sign-in codes don't use Twilio's or Resend's keys in Supabase: Supabase hands every code to the live site (its send hooks, `/api/auth/hooks/sms` and `/email`, signed with `LIVE_AUTH_HOOK_SECRET`), which sends it with the site's own keys and limits (`src/domain/auth-messages.ts`): sign-in codes by email; texts only to confirm a new Australian mobile, at most five a day per person; no sign-in by text and no changing an email address.

The environment must be locked to releases (security review, 03/11/2026), as anything that names it gets its secrets:

1. GitHub → the repository → Settings → Environments → live.
2. Deployment branches and tags: "Selected branches and tags", and add `main`.
3. Required reviewers: tick it and add the owner, so each release and each new admin waits for the owner's click.

The workflows also refuse to run from any branch but `main`.

## Stage 3: the switch-over

1. Create `main` from the tested commit (the owner's "release"). `live-deploy.yml` runs: migrations, the live sign-in settings (`deploy/shifta-live`, read back to check every code goes through the live site's send hooks), the real setup, the scheduled jobs' target, then the live build. Codes are sent once step 2 points the address at the live site.
2. In Vercel, move www.shifta.com.au and shifta.com.au from the demo project to the live project, and give the demo project demo.shifta.com.au (a CNAME record at VentraIP).
3. In `deploy/muster-dev/supabase/config.toml`, set `site_url` to https://demo.shifta.com.au and push: the demo's sign-in links and scheduled jobs follow it. Set the demo Vercel project's `NEXT_PUBLIC_SITE_URL` to match.
4. Run `live-deploy.yml` again (Actions → "Deploy the live site" → Run workflow), so the scheduled jobs check passes against the live site. Then follow "Being found on Google" below, the same day.
5. The owner signs in on the live site once; run "Make an admin on the live site" with their email, hello@shifta.com.au. They set up an authenticator app at their next sign-in.
6. The owner enters, in Admin → Settings: company details (the legal name, ABN and email are already there), bank account, margin, on-costs (including the workers' compensation rate) and anything else marked as a placeholder; and checks the approved documents in Admin → Agreements.
7. Run-through with the owner's own email and mobile: sign-in code by email (the bot check first: it couldn't be tried from the build environment, where Cloudflare is blocked), the mobile saved at sign-up (no code while texts are off), a site address search, a test shift booked (open NSW for it, then close it again), and its messages. Then archive the test records.
8. **The owner's company signs up as the first business** (owner, 18/11/2026), with an email other than the admin's, as each login has one role (like hello+business@shifta.com.au, which arrives in the same inbox). An admin approves it in Admin → Businesses.
9. **No shifts before workers' compensation** (owner, 16/11/2026): the live site starts with every state closed, so businesses can sign up and set up shifts but can't post them. Workers can sign up and send their documents, but approve none until the cover starts, as approving a worker starts their employment. The launch notice is on from the start (owner, 20/11/2026), so every page says "Shifts start in early 2027" and that we'll email people when we open.
10. **One whole example payroll before the first worker starts** (owner, 16/12/2026). Once the payroll provider is picked (section 3 of `docs/launch-questions.md`), I make an example week with the app, as the acceptance run does. It has each kind of pay:
    - ordinary hours and overtime, past the day's limit and the week's 38 hours;
    - a Saturday, a Sunday and a public holiday;
    - a night shift past midnight and a call-out;
    - each allowance, a short rest top-up and a late cancellation.

    I send you its payroll file, its invoices and each worker's pay. You load the file into the provider's trial and check each worker's pay there against Shifta's, to the cent: hours, each rate, allowances, super and the total. Work out a few workers' pay by hand from the pay guides as well (or ask your accountant), so it's checked against the awards and not only against Shifta. Then practise fixing an underpayment in the trial (below) and look at the payslip and the super. Don't open for shifts until every worker matches; if one doesn't, send me the worker and both amounts.
11. **The pilot** (owner, 16/12/2026), once icare's cover is in place, the example payroll matches and you've settled which restoration work we take (section 6 of `docs/launch-questions.md`): open NSW in Admin → Licences, but leave the launch notice on, so people who sign up meanwhile still wait for us and nobody is promised a quick check. Then follow "The first four weeks" below.
12. **Opening for everyone**, after the pilot: in Admin → Settings, switch off the launch notice, then press "Email everyone that we're open". It tells each worker and business user once, 80 a press; on Resend's free plan (100 emails a day), press again the next day for the rest. Check the businesses and workers who've been waiting, as usual.

### Being found on Google

The same day www.shifta.com.au becomes the live site (free, about 30 minutes; owner, 23/12/2026). The demo asks search engines not to list it, and the live site doesn't, so nothing shows on Google before then.

1. **Check the live site can be listed** (Claude): the home page has no `noindex`, and names its own address as canonical; https://www.shifta.com.au/robots.txt lets crawlers in and names the sitemap; https://www.shifta.com.au/sitemap.xml lists the pages at www.shifta.com.au.
2. **shifta.com.au leads to www for good** (Claude or the owner): in Vercel, the live project → Settings → Domains, shifta.com.au redirects to www.shifta.com.au with "308 Permanent Redirect".
3. **Google Search Console** (the owner): at search.google.com/search-console, signed in as hello@shifta.com.au, add a Domain property for shifta.com.au. Google shows a TXT record; add it at VentraIP, wait a few minutes and press Verify.
4. **Send the sitemap** (the owner): in Search Console → Sitemaps, enter `https://www.shifta.com.au/sitemap.xml` and press Submit.
5. **Ask for the home page** (the owner): paste `https://www.shifta.com.au/` in the box at the top of Search Console, press Enter, then "Request indexing".
6. **Check what Google reads** (Claude or the owner): run the home page through https://search.google.com/test/rich-results. It should show no errors.
7. **A week later**, Search Console → Pages says which pages are in. After a month, Performance shows what people searched for, which decides what to write next.

What helps most after that is outside the website: a Google Business Profile with real reviews once shifts start, and links from businesses and directories people already use.

## The first four weeks

The first four weekly pay runs are a pilot (owner, 16/12/2026, after ChatGPT's re-check):

- **Who:** two or three businesses you trust, and 10 to 20 workers you've checked. Agree with the businesses which few work types they'll post: ones you know well. Approve only those businesses and workers (Admin → Businesses, Admin → Verification); everyone else who signs up waits.
- **One owner each:** each pilot business has one owner on Shifta, who gets its messages. Ask them not to add, remove or change anyone on their Shifta team during the pilot without telling you first (owner, 19/12/2026, after Codex's review of the follow-up). If someone does leave, messages waiting for them go to the business's owners instead.
- **What the pilot sees:** while the launch notice is on, the pilot businesses' dashboards still say we'll email them when they can post, so tell them they can post already. The bar at the top of the app says when shifts start. To keep it true for the pilot, change "When shifts start" in Admin → Settings to something like "for everyone on 15 February".
- **Every pay run checked by hand:** leave "Issue the weekly pay run automatically" off (Admin → Settings → Pay and billing). Check each invoice's lines on Admin → Pay runs before issuing the run. Then load the payroll file into the provider, and before anyone is paid, check each worker's pay there against Shifta's: hours, rates, allowances and super. Hours held back (Pay runs says how many) go in a catch-up once they're settled, which you can issue until the Sunday. On the Monday, Pay runs moves on to the next week, so hours settled on the Monday or Tuesday go in that week's run on Wednesday instead, dated by the day they were worked: nothing is missed, but those workers are paid a day or two later than a catch-up would have paid them.
- **Site names:** a site's name shows in workers' messages, on their phone's screen too, so check with the pilot businesses that none of their sites' names gives a customer's name or home address. A suburb or the job does ("Granville flood job").
- **Their own phones:** ask the pilot workers to clock in on their own phone, and to sign out of Shifta before anyone else uses it. Before they tap Clock in or Clock out, they check the button names today's shift, especially on a page left open overnight.
- **Their own browser:** business users and our team each use Shifta in their own browser profile or computer login (owner, 19/12/2026, after Codex's follow-up review). Someone signing in where another person is signed in signs that person out first, even if they then type the wrong code, and a shared browser passes notifications from one person to the next.
- **Timesheets checked each day by the business:** ask each pilot business to open Timesheets every day, approve or change what's under "To approve", and add hours under "No hours yet", rather than waiting for our emails. Hours nobody approves in time approve themselves.
- **Hours checked each day by us:** look over Admin → Hours to check. It lists the last week's hours with no clock-out, typed in by hand, more than an hour off the roster (which is how a clock-in on the wrong day's booking shows up) or settled by our team, and older shifts' hours typed in or settled that week. If some look wrong, ring the business: until it approves them, it can change them or query them with us, and once they're approved, the worker can query them. Either way the query comes to Admin → Queues. Shifts nobody clocked in to are in Queues as possible no-shows. Hours we've settled, or that have been paid, can't be changed or queried again in Shifta: pay anything owed as below, and credit anything overcharged with a credit note.
- **Every hours decision confirmed:** when you settle a query in Queues, both sides are told by message. Ring or message the worker and the business as well, to check each heard the outcome, even when Queues says they were told, and keep a simple list: the date, the worker, the business, the outcome and who you spoke to. If a message couldn't be saved, Queues says who.
- **Late cancellations rung through:** ask the pilot businesses to ring the worker before they press Cancel within about 3 hours of the start, as the worker may already be on their way. The worker's mobile is on the job's page only while they're booked, so it's gone once the booking is cancelled (the Cancel box says so). If they've already cancelled, they ring you, and you ring the worker.
- **Hours left alone during a pay run:** don't settle or correct hours while a pay run is being issued. If it happens, reload Admin → Pay runs and check that worker's lines again before issuing.
- **Every call-out watched:** ask the pilot businesses to tell you when they post one. Follow it on Admin → Shift board (marked Urgent) until someone's booked, and check how many workers it reached. If it isn't filled, you're emailed after the "Call-out not taken after" time: ring the business. If they chose to pick from applicants, someone may already have applied, so ask them to look at the job.
- **Every invoice confirmed:** after each run, check its page on Admin → Pay runs says Done, then confirm with each business that the invoice arrived, and that it's paid by its due date.
- **Payment records kept:** from the first pay run, keep every payroll file, the provider's pay reports and payslips, and the bank records of what was paid, for 7 years.
- **If messages or sign-in codes stop:** tell me straight away. One place to look is Vercel → the live project → Firewall. Its automatic guard against bots can also turn away our own system's calls to the site, which send the reminders, alerts and sign-in codes.
- **Anything wrong:** tell me before the next pay run. A worker paid too little is put right as below.

### What to tell them

Before their first shift, send each pilot business and worker these points, in your own words.

**Businesses:**

- Your owner is your business's one Shifta login for our messages. Tell us before you add, remove or change anyone on your Shifta team.
- Use Shifta in your own browser profile or computer login, not one someone else uses.
- Open Timesheets every day: approve or change the hours under "To approve", and add any under "No hours yet". Don't wait for our email: hours nobody approves in time approve themselves.
- To cancel within 3 hours of the start, ring the worker before you press Cancel: their number goes from the job's page once it's cancelled. If you've already cancelled, ring us.
- Tell us when you post a call-out.

**Workers:**

- Use Shifta on your own phone, and sign out before anyone else uses it.
- Before you tap Clock in or Clock out, check the button names today's shift.
- If your hours look wrong once the business has approved them, query them in Timesheets.

After four weeks without a problem, open for everyone (step 12).

## Fixing an underpayment

Paid hours are locked in Shifta, and an invoice that's gone out never changes. So pay that was too low is put right through the payroll provider:

1. **Work out what's owed:** the worker, the shifts, the amount and why. I can work it out from Shifta's records. When hours are corrected after their week was paid, and that leaves a worker owed more for a paid shift (it should have been overtime, say), Shifta does it for you: you're emailed, and a "Paid hours owed more" matter in Admin → Queues says how much. Settle the matter once it's paid, noting what you did.
2. **Pay it as soon as you can:** as back pay in the next pay, or in a pay of its own straight away if it's large. Pay super on it as you would on the pay it makes up (none on overtime), with that pay. The provider reports it through Single Touch Payroll.
3. **Tell the worker** in writing what was wrong, how much they're owed, and when it'll be paid.
4. **Keep the record:** the payslip shows the amount. Note the cause and the shifts in the provider, and on the matter in Admin → Queues if it came from one.
5. **Fix the cause:** for a rate card or setting, tell me and I'll check it; for a mistake in the app, I'll fix it with a test.
6. **If the business should have paid more too** (say, hours approved short), it's your call: absorb it, or agree it with the business and charge it on a separate invoice. Shifta can't add to an invoice that's gone out; its credit notes only lower what's owed.

## Pausing a kind of work

If the insurer or SafeWork NSW says to stop a kind of work, say all restoration work (23/12/2026, after Codex's review of the home page):

1. **Stop new jobs:** in Admin → Catalogues → Work categories, open the work type, switch off "Active" near the bottom and press "Save changes". The list then shows it as Hidden. For restoration, do Restoration labourer and Restoration technician. Nobody can post them, and once all of an industry's work types are off, its box leaves the home page. The rest of the home page and the questions page stop naming restoration too. Call-outs stay, as they aren't only for restoration.
   - **Some words stay:** the sign-up pages, the picture on the sign-in page, the app stores' listing, and the picture that shows when someone shares a link. Ask me to change them. For any other kind of work, the first screen's line, the line under "Casual work in Sydney" and the home page's description on Google stay as well: only restoration's follow the switch.
   - **Strip-outs have no switch of their own.** They're part of Restoration labourer, with pack-outs and moving equipment, so switching it off stops them all. To stop only strip-outs, leave it on, agree that with each business that books it, and ask me to take strip-outs out of the work type's description. The website doesn't offer them (24/12/2026).
   - **Mould, fire and smoke clean-ups have no switch of their own either.** They're part of Restoration technician, with drying and moisture readings, so switching it off stops them all. The first screen, restoration's box and the questions page go on naming technicians, fire and mould, so ask me to take off the ones that have stopped.
2. **Look after what's already posted:** jobs already up stay open to workers, and bookings stand. Find them in Admin → Shift board: choose "30 days", press "Show shifts" and look down the Work column. A business's name opens its page, with its people's mobiles and each site's contact. Ring each one and ask it to cancel anything that shouldn't go ahead, shifts more than 30 days away included, as the board doesn't show those.
   - **If a shift starts within 12 hours,** the Cancel box tells them each booking is charged 3 hours. Say you'll take it off, and issue a credit note once the invoice is out (Admin → Invoices → the invoice → Credit notes) for the cancellation's amount plus 10% GST, as the invoice's lines are before GST. The worker is still paid.
   - **Can't reach one?** Put the business on hold on its page: nobody else can be booked on its shifts until you take it off hold. Bookings already made stand, so ring those workers yourself. Admin shows how many are booked but not who, so open Supabase → the live project → SQL Editor, paste this and press Run. It only reads, and lists everyone booked on work you've switched off, with their mobiles:

     ```sql
     select to_char(s.starts_at at time zone 'Australia/Sydney', 'DD/MM/YYYY HH24:MI') as starts,
       c.name as work, coalesce(b.trading_name, b.legal_name) as business,
       concat_ws(' ', coalesce(w.preferred_name, w.legal_first_name), w.legal_last_name) as worker,
       p.phone as mobile
     from assignments a
     join shifts s on s.id = a.shift_id
     join jobs j on j.id = s.job_id
     join categories c on c.id = j.category_id
     join businesses b on b.id = j.business_id
     join workers w on w.id = a.worker_id
     join profiles p on p.id = w.profile_id
     where a.status = 'confirmed' and s.ends_at > now() and not c.active
     order by s.starts_at;
     ```

   - **If Queues then asks about a possible no-show** for someone you told not to go, don't choose "They didn't come": it goes on their record. Tell me instead.
3. **You don't need to switch off the industry** (Admin → Catalogues → Industries): that alone doesn't stop the work, and its box already leaves the home page with its work types.
4. **To start again,** switch them back on the same way: restoration is first again straight away. Workers who saved their Work types page while it was off, or signed up then, need to add it. If you'd raised someone above level 1, set that again (Admin → Workers → the worker → Work types and levels).

## Releasing after that

Changes go to the demo first. When the owner says "release": wait for the commit's checks to pass on the development branch, push it to `main`, and watch "Deploy the live site" and the Vercel build. Release when nobody is paying anyone: don't issue a pay run or a catch-up, or download a payroll file, until "Deploy the live site" has finished, as the database is updated a few minutes before the site. If "Issue the weekly pay run automatically" is on, don't release on a Wednesday before 9 am, when it runs. A commit whose checks haven't all passed is refused; once they have, run the workflow again (Actions → "Deploy the live site" → Run workflow). A migration must work with the site version before it, as the database is updated first.
