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
4. Run `live-deploy.yml` again (Actions → "Deploy the live site" → Run workflow), so the scheduled jobs check passes against the live site.
5. The owner signs in on the live site once; run "Make an admin on the live site" with their email, hello@shifta.com.au. They set up an authenticator app at their next sign-in.
6. The owner enters, in Admin → Settings: company details (the legal name, ABN and email are already there), bank account, margin, on-costs (including the workers' compensation rate) and anything else marked as a placeholder; and checks the approved documents in Admin → Agreements.
7. Run-through with the owner's own email and mobile: sign-in code by email (the bot check first: it couldn't be tried from the build environment, where Cloudflare is blocked), the mobile saved at sign-up (no code while texts are off), a site address search, a test shift booked (open NSW for it, then close it again), and its messages. Then archive the test records.
8. **The owner's company signs up as the first business** (owner, 18/11/2026), with an email other than the admin's, as each login has one role (like hello+business@shifta.com.au, which arrives in the same inbox). An admin approves it in Admin → Businesses.
9. **No shifts before workers' compensation** (owner, 16/11/2026): the live site starts with every state closed, so businesses can sign up and set up shifts but can't post them. Workers can sign up and send their documents, but approve none until the cover starts, as approving a worker starts their employment. The launch notice is on from the start (owner, 20/11/2026), so every page says "Shifts start in early 2027" and that we'll email people when we open.
10. **Opening for shifts**, once icare's cover is in place: in Admin → Settings, switch off the launch notice; open NSW in Admin → Licences; then, back in Settings, press "Email everyone that we're open". It tells each worker and business user once, 80 a press; on Resend's free plan (100 emails a day), press again the next day for the rest.

## Releasing after that

Changes go to the demo first. When the owner says "release": wait for the commit's checks to pass on the development branch, push it to `main`, and watch "Deploy the live site" and the Vercel build. A commit whose checks haven't all passed is refused; once they have, run the workflow again (Actions → "Deploy the live site" → Run workflow). A migration must work with the site version before it, as the database is updated first.
