import {
  expect,
  test,
  type APIRequestContext,
  type Route,
} from "@playwright/test";

import {
  bookTestWorker,
  enterEmailedCode,
  expectAccessible,
  pageAs,
  postTestJob,
  releaseTestJob,
  serviceClient,
  signInAsDemo,
  signInAsNewWorker,
  startTomorrow,
} from "./helpers";

// Jobs, devices, preferences and settings these tests change, put back
// afterwards so later runs (and other tests) start clean.
const posted: string[] = [];
const people: string[] = [];

async function putBack(profileId: string) {
  const service = serviceClient();
  await service.from("push_subscriptions").delete().eq("profile_id", profileId);
  await service.from("app_devices").delete().eq("profile_id", profileId);
  await service
    .from("profiles")
    .update({ notification_prefs: {} })
    .eq("id", profileId);
}

test.afterEach(async () => {
  const service = serviceClient();
  for (const jobId of posted.splice(0)) await releaseTestJob(jobId);
  for (const profileId of people.splice(0)) await putBack(profileId);
  await service
    .from("settings")
    .update({ value: { start: "00:00", end: "00:00" } })
    .eq("key", "quiet_hours");
  await service.from("notification_templates").delete().neq("key", "");
});

/**
 * A demo worker's profile, with no devices or preferences left from
 * earlier runs, put back the same way afterwards.
 */
async function personCalled(name: string) {
  const [first, ...rest] = name.split(" ");
  const { data } = await serviceClient()
    .from("workers")
    .select("profiles(id, email)")
    .eq("legal_first_name", first)
    .eq("legal_last_name", rest.join(" "))
    .single();
  const profile = data!.profiles as unknown as { id: string; email: string };
  await putBack(profile.id);
  people.push(profile.id);
  return profile;
}

/** A Westside shift tomorrow, booked for the worker. */
async function shiftTomorrow(name: string) {
  const job = await postTestJob({
    business: "Westside Cleaning",
    site: "Blacktown office tower",
    category: "Commercial cleaner",
    fillMode: "auto",
  });
  posted.push(job.jobId);
  const { email } = await bookTestWorker(job.shiftId, name);
  const start = startTomorrow();
  await serviceClient()
    .from("shifts")
    .update({
      starts_at: new Date(start).toISOString(),
      ends_at: new Date(start + 2 * 3_600_000).toISOString(),
    })
    .eq("id", job.shiftId);
  return { jobId: job.jobId, email };
}

async function runJob(request: APIRequestContext, job: string) {
  serviceClient(); // loads the local environment
  const response = await request.get(`/api/cron/${job}`, {
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  expect(response.status()).toBe(200);
}

/**
 * What reached the worker about the job, by email (workers without app
 * notifications; owner, 16/11/2026) or push.
 */
async function sent(
  channel: "email" | "push",
  recipient: string,
  jobId: string,
) {
  const { data } = await serviceClient()
    .from("dev_outbox")
    .select("subject, body")
    .eq("channel", channel)
    .eq("recipient", recipient)
    .like(
      channel === "email" ? "body" : "meta->>url",
      `%/worker/shifts/${jobId}`,
    );
  return data ?? [];
}

test("a worker who turns notifications on gets them in the app instead of emails", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const name = "Fatima Al-Sayed";
  const { email } = await personCalled(name);
  await signInAsDemo(page, name);
  await page.goto("/worker/settings");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Turn on notifications" }).click();
  await expect(
    page.getByRole("button", { name: "Turn off notifications" }),
  ).toBeVisible();

  const { jobId } = await shiftTomorrow(name);
  await runJob(request, "reminders");
  // The work, business and time, but never the address or who to call,
  // which stay off the phone's screen (Codex re-check).
  expect(await sent("push", email, jobId)).toEqual([
    expect.objectContaining({
      subject: "Upcoming shift",
      body: expect.stringMatching(
        /^Reminder: Commercial cleaner for Westside Cleaning on [^.]+\.$/,
      ),
    }),
  ]);
  expect(await sent("email", email, jobId)).toEqual([]);

  await page.goto("/worker/notifications");
  const reminder = page
    .getByRole("listitem")
    .filter({ hasText: "Upcoming shift" })
    .first();
  await expect(reminder.getByText("New")).toBeVisible();
  await expect(
    reminder.getByText(/^Reminder: Commercial cleaner for Westside Cleaning/),
  ).toBeVisible();
  await expectAccessible(page);
});

// Codex review: on a shared phone or computer, the next person mustn't get,
// or see as theirs, the last person's notifications.
test("signing out takes this device's notifications off the account", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const devices = async (profileId: string) =>
    (
      await serviceClient()
        .from("push_subscriptions")
        .select("id", { count: "exact", head: true })
        .eq("profile_id", profileId)
    ).count;
  const first = await personCalled("Fatima Al-Sayed");
  const second = await personCalled("Hannah Schmidt");
  await signInAsDemo(page, "Fatima Al-Sayed");
  await page.goto("/worker/settings");
  await page.getByRole("button", { name: "Turn on notifications" }).click();
  await expect(
    page.getByRole("button", { name: "Turn off notifications" }),
  ).toBeVisible();
  expect(await devices(first.id)).toBe(1);

  await page.getByRole("button", { name: "Sign out" }).first().click();
  await page.waitForURL((url) => url.pathname === "/");
  expect(await devices(first.id)).toBe(0);

  // The next person on it sees them off until they turn them on.
  await signInAsDemo(page, "Hannah Schmidt");
  await page.goto("/worker/settings");
  await expect(
    page.getByRole("button", { name: "Turn on notifications" }),
  ).toBeVisible();

  // Codex re-check: without the cookie that says which device this is, the
  // page says so itself.
  await page.getByRole("button", { name: "Turn on notifications" }).click();
  await expect(
    page.getByRole("button", { name: "Turn off notifications" }),
  ).toBeVisible();
  expect(await devices(second.id)).toBe(1);
  await page.context().clearCookies({ name: "notify-device" });
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await page.waitForURL((url) => url.pathname === "/");
  expect(await devices(second.id)).toBe(0);
  expect(
    await page.evaluate(() => localStorage.getItem("demo-push-endpoint")),
  ).toBeNull();
});

// Codex focused re-check: a session that ended without signing out left
// this device getting the last person's notifications, even once someone
// else had signed in on it. A check that can't get through is tried again
// once there's signal, and the device stays subscribed for the person here
// to turn on for themselves (Codex follow-up, 67 and 68).
test("opening the app takes this device's notifications off someone else's account", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { id } = await personCalled("Fatima Al-Sayed");
  const endpoints = async () =>
    (
      await serviceClient()
        .from("push_subscriptions")
        .select("endpoint")
        .eq("profile_id", id)
    ).data
      ?.map((row) => row.endpoint)
      .toSorted();
  await signInAsDemo(page, "Fatima Al-Sayed");
  await page.goto("/worker/settings");
  await page.getByRole("button", { name: "Turn on notifications" }).click();
  await expect(
    page.getByRole("button", { name: "Turn off notifications" }),
  ).toBeVisible();
  const shared = await page.evaluate(() =>
    localStorage.getItem("demo-push-endpoint"),
  );
  expect(shared).toMatch(/^https:\/\/push\.example\/demo\//);
  // Her own phone, somewhere else.
  const own = `https://push.example/e2e/${id}/own-phone`;
  await serviceClient()
    .from("push_subscriptions")
    .insert({ profile_id: id, endpoint: own, p256dh: "e2e", auth: "e2e" });

  // Her session ends without signing out, and Hannah signs in here while
  // the check can't get through.
  await page.context().clearCookies({ name: /^sb-.+-auth-token/ });
  let tries = 0;
  await page.route("**/auth/this-device", async (route) => {
    tries += 1;
    await route.abort();
  });
  await signInAsDemo(page, "Hannah Schmidt");
  await expect.poll(() => tries).toBeGreaterThan(0);
  expect(await endpoints()).toEqual([shared!, own].toSorted());

  // Once there's signal again, it's tried again.
  await page.unroute("**/auth/this-device");
  await page.context().setOffline(true);
  await page.context().setOffline(false);
  await expect.poll(endpoints).toEqual([own]);
  expect(
    (await page.context().cookies()).some(
      (cookie) => cookie.name === "notify-device",
    ),
  ).toBe(false);

  // They're off for Hannah until she turns them on.
  await page.goto("/worker/settings");
  await page.getByRole("button", { name: "Turn on notifications" }).click();
  await expect(
    page.getByRole("button", { name: "Turn off notifications" }),
  ).toBeVisible();
  expect(await endpoints()).toEqual([own]);
});

// Codex's review of the follow-up (67): signal coming back while a check
// was under way was missed, and one that failed with signal wasn't tried
// again until the signal dropped or the page was looked at again.
test("a device check that fails is tried again on the same page", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { id } = await personCalled("Fatima Al-Sayed");
  const endpoints = async () =>
    (
      await serviceClient()
        .from("push_subscriptions")
        .select("endpoint")
        .eq("profile_id", id)
    ).data?.map((row) => row.endpoint);
  await signInAsDemo(page, "Fatima Al-Sayed");
  await page.goto("/worker/settings");
  await page.getByRole("button", { name: "Turn on notifications" }).click();
  await expect(
    page.getByRole("button", { name: "Turn off notifications" }),
  ).toBeVisible();
  expect(await endpoints()).toHaveLength(1);

  // Her session ends without signing out, and Hannah signs in here. The
  // check hangs, and the signal drops and comes back meanwhile.
  await page.context().clearCookies({ name: /^sb-.+-auth-token/ });
  const held: Route[] = [];
  let answered = 0;
  const failSoFar = async () => {
    while (answered < held.length) {
      await held[answered++]!.abort().catch(() => {});
    }
    return answered;
  };
  await page.route("**/auth/this-device", (route) => {
    held.push(route);
  });
  await signInAsDemo(page, "Hannah Schmidt");
  await expect.poll(() => held.length).toBeGreaterThan(0);
  // In development, React starts the page's checks twice.
  await page.waitForTimeout(1_000);
  await page.context().setOffline(true);
  await page.context().setOffline(false);

  // It fails, and it's asked again straight away, as the signal came back.
  const first = await failSoFar();
  await expect.poll(() => held.length, { timeout: 3_000 }).toBe(first + 1);

  // That fails too, with signal: it's asked again a few seconds later, on
  // the same page, and goes through.
  const second = await failSoFar();
  await expect.poll(() => held.length, { timeout: 15_000 }).toBe(second + 1);
  await held.at(-1)!.continue();
  await expect.poll(endpoints).toEqual([]);
  await expect(page).toHaveURL(/\/worker$/);
});

// Codex follow-up (67): a tab remembered checking the device for the
// person signed in, so it skipped the check when they came back, even
// though someone else had turned notifications on in another tab since.
test("a tab someone used before checks the device again when they're back", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { id } = await personCalled("Fatima Al-Sayed");
  const endpoints = async () =>
    (
      await serviceClient()
        .from("push_subscriptions")
        .select("endpoint")
        .eq("profile_id", id)
    ).data?.map((row) => row.endpoint);

  // Hannah uses this tab, then signs out.
  await signInAsDemo(page, "Hannah Schmidt");
  await page.goto("/worker/settings");
  await expect(
    page.getByRole("button", { name: "Turn on notifications" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await page.waitForURL((url) => url.pathname === "/");

  // Fatima turns notifications on in another tab, and her session ends
  // without signing out.
  const other = await page.context().newPage();
  await signInAsDemo(other, "Fatima Al-Sayed");
  await other.goto("/worker/settings");
  await other.getByRole("button", { name: "Turn on notifications" }).click();
  await expect(
    other.getByRole("button", { name: "Turn off notifications" }),
  ).toBeVisible();
  await other.close();
  expect(await endpoints()).toHaveLength(1);
  await page.context().clearCookies({ name: /^sb-.+-auth-token/ });

  // Hannah signs back in on the first tab, which checks the device again.
  await signInAsDemo(page, "Hannah Schmidt");
  await expect.poll(endpoints).toEqual([]);
});

// Codex re-check: someone else's sign-in link opened on this device doesn't
// switch accounts behind the back of the person signed in, whose
// notifications would otherwise keep coming here.
test("a sign-in link opened where someone's signed in asks them to sign out first", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { id } = await personCalled("Fatima Al-Sayed");
  const devices = async () =>
    (
      await serviceClient()
        .from("push_subscriptions")
        .select("id", { count: "exact", head: true })
        .eq("profile_id", id)
    ).count;
  await signInAsDemo(page, "Fatima Al-Sayed");
  await page.goto("/worker/settings");
  await page.getByRole("button", { name: "Turn on notifications" }).click();
  await expect(
    page.getByRole("button", { name: "Turn off notifications" }),
  ).toBeVisible();
  expect(await devices()).toBe(1);

  await page.goto("/auth/confirm?token_hash=e2e-someone-else&type=magiclink");
  await expect(
    page.getByRole("heading", { name: "Already signed in" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Continue as Fatima" }),
  ).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Sign out first" }).click();
  await page.waitForURL((url) => url.pathname === "/auth/confirm");
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
  expect(await devices()).toBe(0);
});

// Codex pre-pilot re-check: a code typed on a page opened before someone
// else signed in signs them out first, taking this device off their
// notifications as signing out does, rather than switching accounts under
// them.
test("a code typed where someone else is signed in signs them out first", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const first = await personCalled("Fatima Al-Sayed");
  const second = await personCalled("Hannah Schmidt");
  const devices = async () =>
    (
      await serviceClient()
        .from("push_subscriptions")
        .select("id", { count: "exact", head: true })
        .eq("profile_id", first.id)
    ).count;
  await page.goto("/login");
  await page.getByLabel("Email address").fill(second.email);
  const sentAfter = new Date();
  await page.getByRole("button", { name: "Email me a code" }).click();
  await expect(
    page.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();

  // Meanwhile Fatima signs in on another tab and turns notifications on.
  const other = await page.context().newPage();
  await signInAsDemo(other, "Fatima Al-Sayed");
  await other.goto("/worker/settings");
  await other.getByRole("button", { name: "Turn on notifications" }).click();
  await expect(
    other.getByRole("button", { name: "Turn off notifications" }),
  ).toBeVisible();
  expect(await devices()).toBe(1);
  await other.close();

  await enterEmailedCode(page, second.email, sentAfter);
  await expect(page).toHaveURL(/\/worker$/);
  expect(await devices()).toBe(0);
  expect(
    await page.evaluate(() => localStorage.getItem("demo-push-endpoint")),
  ).toBeNull();
  await page.goto("/worker/settings");
  await expect(page.getByRole("main").getByText(second.email)).toBeVisible();
});

test("a worker with the phone app gets reminders there instead of emails", async ({
  request,
}) => {
  const name = "Fatima Al-Sayed";
  const { id, email } = await personCalled(name);
  // What the app saves when notifications are turned on (docs/apps.md).
  await serviceClient()
    .from("app_devices")
    .insert({
      profile_id: id,
      platform: "android",
      token: `e2e-${id}-phone-token`,
    });

  const { jobId } = await shiftTomorrow(name);
  await runJob(request, "reminders");
  const { data: pushed } = await serviceClient()
    .from("dev_outbox")
    .select("subject, meta")
    .eq("channel", "push")
    .eq("recipient", email)
    .like("meta->>url", `%/worker/shifts/${jobId}`);
  expect(pushed).toEqual([
    {
      subject: "Upcoming shift",
      meta: expect.objectContaining({ app: "android" }),
    },
  ]);
  expect(await sent("email", email, jobId)).toEqual([]);
});

test("a worker can turn reminders off, and still sees them in the app", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const name = "Priya Patel";
  const { email } = await personCalled(name);
  await signInAsDemo(page, name);
  await page.goto("/worker/settings");
  // A tap before the page is ready does nothing, so tap until it's off.
  const reminders = page.getByRole("switch", { name: /Shift reminders/ });
  await expect(async () => {
    if ((await reminders.getAttribute("aria-checked")) === "true") {
      await reminders.click();
    }
    await expect(reminders).toHaveAttribute("aria-checked", "false", {
      timeout: 1_000,
    });
  }).toPass();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(
    page.getByText("Saved. We'll send you what you've chosen."),
  ).toBeVisible();

  const { jobId } = await shiftTomorrow(name);
  await runJob(request, "reminders");
  expect(await sent("email", email, jobId)).toEqual([]);
  await page.goto("/worker/notifications");
  await expect(page.getByText("Upcoming shift").first()).toBeVisible();
});

/** Quiet hours from an hour ago to an hour from now, Sydney time. */
async function quietHoursNow() {
  const local = (offset: number) =>
    new Date(Date.now() + offset * 3_600_000).toLocaleTimeString("en-GB", {
      timeZone: "Australia/Sydney",
      hour: "2-digit",
      minute: "2-digit",
    });
  await serviceClient()
    .from("settings")
    .update({ value: { start: local(-1), end: local(1) } })
    .eq("key", "quiet_hours");
}

/** Lets messages held for later go when the notifications job next runs. */
async function dueNow(ids: string[]) {
  await serviceClient()
    .from("notifications")
    .update({ send_after: new Date(Date.now() - 60_000).toISOString() })
    .in("id", ids);
}

test("opening the inbox reads every message, with older ones a link away (Audit 04)", async ({
  page,
}) => {
  const email = await signInAsNewWorker(page);
  const service = serviceClient();
  const { data: profile } = await service
    .from("profiles")
    .select("id")
    .eq("email", email)
    .single();
  // 70 messages in the app, a minute apart, none read yet.
  const first = Date.now() - 70 * 60_000;
  const { error } = await service.from("notifications").insert(
    Array.from({ length: 70 }, (_, i) => {
      const at = new Date(first + i * 60_000).toISOString();
      return {
        profile_id: profile!.id,
        template: "e2e_inbox",
        title: `Test message ${i + 1}`,
        body: "A message for the inbox test.",
        message: "A message for the inbox test.",
        created_at: at,
        sent_at: at,
      };
    }),
  );
  expect(error).toBeNull();
  const unread = async () => {
    const { count } = await service
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("profile_id", profile!.id)
      .is("read_at", null);
    return count;
  };
  const message = (n: number) =>
    page.getByRole("heading", { name: `Test message ${n}`, exact: true });
  const unreadNumber = page.getByText(/^\d+ new$/);
  await page.reload();
  await expect(unreadNumber.first()).toHaveText(/^7\d new$/);

  await page.goto("/worker/notifications");
  await expect(message(70)).toBeVisible();
  await expect(message(20)).toHaveCount(0);
  // Every message is read, not just the 50 on screen, so the unread
  // number clears.
  await expect.poll(unread).toBe(0);
  await page.reload();
  await expect(message(70)).toBeVisible();
  await expect(unreadNumber).toHaveCount(0);

  await page.getByRole("link", { name: "Show older messages" }).click();
  await expect(message(1)).toBeVisible();
  await expect(message(70)).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Show older messages" }),
  ).toHaveCount(0);
  await expectAccessible(page);
  await page.getByRole("link", { name: "Show newer messages" }).click();
  await expect(message(70)).toBeVisible();
});

test("non-urgent messages wait for quiet hours to end", async ({ request }) => {
  test.setTimeout(90_000);
  const service = serviceClient();
  const name = "Hannah Schmidt";
  const { email } = await personCalled(name);
  await quietHoursNow();

  const { jobId } = await shiftTomorrow(name);
  await runJob(request, "reminders");
  expect(await sent("email", email, jobId)).toEqual([]);

  // Quiet hours end: the notifications job sends it.
  const { data: held } = await service
    .from("notifications")
    .select("id")
    .eq("url", `/worker/shifts/${jobId}`)
    .is("sent_at", null);
  expect(held).toHaveLength(1);
  await dueNow(held!.map((message) => message.id));
  await runJob(request, "notifications");
  expect(await sent("email", email, jobId)).toHaveLength(1);
});

test("a reminder held overnight isn't sent once the business cancels the shift; the cancellation is (Audit 04)", async ({
  browser,
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const service = serviceClient();
  const name = "Hannah Schmidt";
  const { email } = await personCalled(name);
  await quietHoursNow();
  const { jobId } = await shiftTomorrow(name);
  await runJob(request, "reminders");
  const { data: held } = await service
    .from("notifications")
    .select("id")
    .eq("url", `/worker/shifts/${jobId}`)
    .is("sent_at", null);
  expect(held).toHaveLength(1);

  // The business cancels overnight; the worker hears at once.
  const startedAt = new Date().toISOString();
  await signInAsDemo(page, "Sofia Rossi");
  await page.goto(`/business/jobs/${jobId}`);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/Why\?/).fill("The insurer postponed the work.");
  await dialog.getByRole("button", { name: "Cancel this shift" }).click();
  await expect(
    page.getByText(/^Cancelled\. We've told the workers\./),
  ).toBeVisible();
  const cancelled = async () => {
    const { data } = await service
      .from("dev_outbox")
      .select("subject")
      .eq("channel", "email")
      .eq("recipient", email)
      .eq("subject", "Shift cancelled")
      .gte("created_at", startedAt);
    return data ?? [];
  };
  expect(await cancelled()).toHaveLength(1);

  // Morning: the reminder is withdrawn, not sent.
  await dueNow(held!.map((message) => message.id));
  await runJob(request, "notifications");
  expect(
    (await sent("email", email, jobId)).map((message) => message.subject),
  ).toEqual(["Shift cancelled"]);
  expect(await cancelled()).toHaveLength(1);
  const { data: reminder } = await service
    .from("notifications")
    .select("withdrawn_reason, sent_at")
    .eq("id", held![0]!.id)
    .single();
  expect(reminder?.withdrawn_reason).toBe("booking_ended");
  expect(reminder?.sent_at).not.toBeNull();

  // Their inbox has the cancellation, and not the reminder.
  const worker = await pageAs(browser, name);
  await worker.goto("/worker/notifications");
  const aboutJob = (title: string) =>
    worker.locator(
      `a[href="/worker/shifts/${jobId}"][aria-label="Open: ${title}"]`,
    );
  await expect(aboutJob("Shift cancelled")).toBeVisible();
  await expect(aboutJob("Upcoming shift")).toHaveCount(0);
  await worker.context().close();
});

test("a booking confirmation held overnight names only the shifts still booked when it goes (Audit 05)", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const service = serviceClient();
  const name = "Hannah Schmidt";
  const { email } = await personCalled(name);
  const { data: worker } = await service
    .from("workers")
    .select("id")
    .eq("legal_first_name", "Hannah")
    .eq("legal_last_name", "Schmidt")
    .single();
  // Two days of work Hannah has applied for.
  const {
    jobId,
    shiftIds: [shiftId, secondId],
  } = await postTestJob({
    business: "Westside Cleaning",
    site: "Blacktown office tower",
    category: "Commercial cleaner",
    fillMode: "pick",
    days: 2,
  });
  posted.push(jobId);
  await service.from("applications").insert(
    [shiftId!, secondId!].map((id) => ({
      shift_id: id,
      worker_id: worker!.id,
    })),
  );

  // The business books Hannah at night, so the confirmation waits.
  await quietHoursNow();
  await signInAsDemo(page, "Sofia Rossi");
  await page.goto(`/business/jobs/${jobId}`);
  await page
    .getByRole("region", { name: "Applicants" })
    .getByRole("button", { name: /^Book 2 shifts for Hannah/ })
    .click();
  await expect(
    page
      .getByRole("region", { name: "Booked" })
      .getByText("Hannah Schmidt", { exact: true }),
  ).toBeVisible();
  const { data: held } = await service
    .from("notifications")
    .select("id, body")
    .eq("template", "booked")
    .eq("url", `/worker/shifts/${jobId}`)
    .is("sent_at", null);
  expect(held).toHaveLength(1);
  expect(held![0]!.body).toContain("2 shifts");

  // Before morning, Hannah is taken off the second day.
  await service
    .from("assignments")
    .update({ status: "cancelled_by_worker" })
    .eq("shift_id", secondId!)
    .eq("worker_id", worker!.id);

  // Morning: it names only the day Hannah is still booked for, in the app too.
  await dueNow([held![0]!.id]);
  await runJob(request, "notifications");
  const emails = await sent("email", email, jobId);
  expect(emails).toHaveLength(1);
  const oneDay =
    /^You're booked: Commercial cleaner for Westside Cleaning in Blacktown, \w{3} \d{1,2} \w{3}, /;
  expect(emails[0]!.body).toMatch(oneDay);
  const { data: confirmation } = await service
    .from("notifications")
    .select("body, shift_ids")
    .eq("id", held![0]!.id)
    .single();
  expect(confirmation?.body).toMatch(oneDay);
  expect(confirmation?.shift_ids).toEqual([shiftId]);
});

test("an email the service was too busy for is sent once it's free, and only once (Audit 04)", async ({
  request,
}) => {
  test.setTimeout(90_000);
  const service = serviceClient();
  const name = "Hannah Schmidt";
  const { id, email } = await personCalled(name);
  // The demo email service is busy for this address (its test switch).
  await service
    .from("profiles")
    .update({ email: email.replace(/@.*$/, "@busy.invalid") })
    .eq("id", id);
  let jobId: string;
  try {
    ({ jobId } = await shiftTomorrow(name));
    await runJob(request, "reminders");
  } finally {
    await service.from("profiles").update({ email }).eq("id", id);
  }
  const { data: waiting } = await service
    .from("notifications")
    .select("id, sent_at, attempts, last_error, send_after")
    .eq("url", `/worker/shifts/${jobId}`);
  expect(waiting).toEqual([
    expect.objectContaining({
      sent_at: null,
      attempts: 1,
      last_error: "email: The email service is busy",
    }),
  ]);
  // Tried again a minute later.
  expect(Date.parse(waiting![0]!.send_after)).toBeGreaterThan(Date.now());

  await dueNow([waiting![0]!.id]);
  await runJob(request, "notifications");
  await runJob(request, "notifications");
  expect(await sent("email", email, jobId)).toHaveLength(1);
  const { data: delivered } = await service
    .from("notifications")
    .select("attempts, delivered_by")
    .eq("id", waiting![0]!.id)
    .single();
  expect(delivered).toEqual({ attempts: 2, delivered_by: ["email"] });
});

test("an admin changes a message's words, and messages use them", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  await signInAsDemo(page, "Alex Morgan");
  await page.goto("/admin/templates");
  await expectAccessible(page);
  await page.getByRole("link", { name: "Reminder the day before" }).click();
  const message = page.getByLabel("Message");
  await message.fill("Don't forget: {{work}} {{when}} at {{shop}}.");
  await page.getByRole("button", { name: "Save wording" }).click();
  await expect(
    page.getByText("{{shop}} isn't something this message can fill in"),
  ).toBeVisible();
  await message.fill(
    "Don't forget: {{work}} for {{business}} {{when}}. Details: {{link}}",
  );
  await expect(
    page.getByText(
      /^Don't forget: Commercial cleaner for Westside Cleaning on Wed 4 Nov from 7:00 am\. Details: https:/,
    ),
  ).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Save wording" }).click();
  await expect(
    page.getByText("Saved. Messages sent from now on use this wording."),
  ).toBeVisible();

  const { email } = await personCalled("Hannah Schmidt");
  const { jobId } = await shiftTomorrow("Hannah Schmidt");
  await runJob(request, "reminders");
  const [reminder] = await sent("email", email, jobId);
  expect(reminder?.body).toMatch(
    /^Don't forget: Commercial cleaner for Westside Cleaning on /,
  );

  await page.getByRole("button", { name: "Use the standard wording" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Use the standard wording" })
    .click();
  await expect(page.getByText("Back to the standard wording.")).toBeVisible();
});
