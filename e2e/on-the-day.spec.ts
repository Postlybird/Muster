import { expect, test, type Browser, type Page } from "@playwright/test";

import { formatDayShort, formatTime, sydneyDateKey } from "../src/lib/format";
import {
  bookTestWorker,
  expectAccessible,
  moveShift,
  pageAs,
  pageLoaded,
  postTestJob,
  releaseTestJob,
  serviceClient,
  signInAsDemo,
} from "./helpers";

// Jobs posted by these tests, released afterwards so bookings never pile up.
const posted: string[] = [];
test.afterEach(async () => {
  for (const jobId of posted.splice(0)) await releaseTestJob(jobId);
});

/** A Westside Cleaning shift at the Blacktown office, started a few minutes ago. */
async function shiftOnNow(worker: string) {
  const job = await postTestJob({
    business: "Westside Cleaning",
    site: "Blacktown office tower",
    category: "Commercial cleaner",
    fillMode: "auto",
  });
  posted.push(job.jobId);
  const booked = await bookTestWorker(job.shiftId, worker);
  await moveShift(job.shiftId, -0.1);
  const { data: site } = await serviceClient()
    .from("sites")
    .select("lat, lng")
    .eq("name", "Blacktown office tower")
    .single();
  return {
    ...job,
    ...booked,
    site: { latitude: Number(site!.lat), longitude: Number(site!.lng) },
  };
}

async function standAt(
  page: Page,
  at: { latitude: number; longitude: number },
) {
  await page.context().grantPermissions(["geolocation"]);
  await page.context().setGeolocation({ ...at, accuracy: 10 });
}

test("a worker clocks in at the site, and out from somewhere else with a reason", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const shift = await shiftOnNow("Hannah Schmidt");
  await standAt(page, shift.site);

  await signInAsDemo(page, "Hannah Schmidt");
  await page.goto(`/worker/shifts/${shift.jobId}`);
  await expect(page.getByRole("heading", { name: /^On now:/ })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Clock in" }).click();
  await expect(
    page.getByText(/^Clocked in at \d+:\d\d [ap]m\.$/).first(),
  ).toBeVisible();

  // Five kilometres away, the phone needs a reason.
  await standAt(page, {
    latitude: shift.site.latitude,
    longitude: shift.site.longitude + 0.054,
  });
  await page.getByRole("button", { name: "Clock out" }).click();
  await page.getByLabel("Why?").fill("Dropping the rubbish at the tip");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Clock out anyway" }).click();
  await expect(
    page.getByText(/You weren't at the site, so we've noted your reason\./),
  ).toBeVisible();
  await expect(
    page.getByText(/Your hours go to the business to approve\./),
  ).toBeVisible();

  // The business sees when they came and went.
  await page.context().clearCookies();
  await signInAsDemo(page, "Sofia Rossi");
  await page.goto(`/business/jobs/${shift.jobId}`);
  await expect(
    page.getByText(/clocked in \d+:\d\d [ap]m, out \d+:\d\d [ap]m\./),
  ).toBeVisible();
});

test("a clock-in without signal is kept and sent once back online", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const shift = await shiftOnNow("Fatima Al-Sayed");
  await standAt(page, shift.site);
  await signInAsDemo(page, "Fatima Al-Sayed");
  await page.goto(`/worker/shifts/${shift.jobId}`);

  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Clock in" }).click();
  await expect(page.getByText(/saved on your phone/)).toBeVisible();
  await page.context().setOffline(false);
  await expect(page.getByText(/^Clocked in at/).first()).toBeVisible();

  const { data: events } = await serviceClient()
    .from("attendance_events")
    .select("kind, offline")
    .eq("assignment_id", (await assignmentOf(shift.shiftId, shift.workerId))!);
  expect(events).toEqual([{ kind: "clock_in", offline: true }]);
});

// Codex pre-pilot re-check: when the phone couldn't keep a clock-in to send
// later, the reason typed for it was cleared all the same.
test("a reason typed for a clock-in the phone can't keep stays to try again", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const shift = await shiftOnNow("Fatima Al-Sayed");
  // Five kilometres away, the phone needs a reason.
  await standAt(page, {
    latitude: shift.site.latitude,
    longitude: shift.site.longitude + 0.054,
  });
  await signInAsDemo(page, "Fatima Al-Sayed");
  await page.goto(`/worker/shifts/${shift.jobId}`);
  await page.getByRole("button", { name: "Clock in" }).click();
  await page.getByLabel("Why?").fill("The gate was locked");

  // The signal drops, and the phone's storage is full.
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new Error("QuotaExceededError");
    };
  });
  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Clock in anyway" }).click();
  await expect(
    page.getByText(/^Your phone couldn't keep your clock-in to send later/),
  ).toBeVisible();
  await expect(page.getByLabel("Why?")).toHaveValue("The gate was locked");
  await page.context().setOffline(false);
  expect(
    await eventsOf((await assignmentOf(shift.shiftId, shift.workerId))!),
  ).toEqual([]);
});

// Codex re-check: when the phone couldn't save that a saved clock-in needs a
// reason, it was sent again and again without the worker being asked.
test("a saved clock-in asks why even when the phone can't save that", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const shift = await shiftOnNow("Fatima Al-Sayed");
  // No location permission: the phone can't say where it is.
  await signInAsDemo(page, "Fatima Al-Sayed");
  await page.goto(`/worker/shifts/${shift.jobId}`);
  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Clock in" }).click();
  await expect(
    page.getByText(/^Clock-in at \d+:\d\d [ap]m saved on your phone\./),
  ).toBeVisible();

  // The phone's storage fills up, then the signal comes back.
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new Error("QuotaExceededError");
    };
  });
  await page.context().setOffline(false);
  await expect(
    page.getByText(
      /^Your clock-in at .+ is saved on your phone\. .+ Your phone can't save anything more just now, so keep this page open until it's sent\.$/,
    ),
  ).toBeVisible();
  await page.getByLabel("Why?").fill("No signal in the basement");
  await page.getByRole("button", { name: "Send clock-in" }).click();
  await expect(page.getByText(/^Clocked in at/).first()).toBeVisible();
  expect(
    (await eventsOf((await assignmentOf(shift.shiftId, shift.workerId))!)).map(
      ({ kind, offline, reason }) => ({ kind, offline, reason }),
    ),
  ).toEqual([
    { kind: "clock_in", offline: true, reason: "No signal in the basement" },
  ]);
});

// Codex review: a saved clock-in the server wants a reason for was lost, and
// a clock-out couldn't be saved behind it.
test("without signal or location, a clock-in and clock-out keep their times and ask why once back online", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const shift = await shiftOnNow("Fatima Al-Sayed");
  // No location permission: the phone can't say where it is.
  await signInAsDemo(page, "Fatima Al-Sayed");
  await page.goto(`/worker/shifts/${shift.jobId}`);

  await page.context().setOffline(true);
  const before = Date.now();
  await page.getByRole("button", { name: "Clock in" }).click();
  await expect(
    page.getByText(/^Clock-in at \d+:\d\d [ap]m saved on your phone\./),
  ).toBeVisible();
  await page.getByRole("button", { name: "Clock out" }).click();
  await expect(
    page.getByText(
      /^Clock-in at \d+:\d\d [ap]m and clock-out at \d+:\d\d [ap]m saved on your phone\./,
    ),
  ).toBeVisible();
  const saved = Date.now();
  await page.context().setOffline(false);

  // Back online, each asks why, keeping the time it happened.
  await expect(page.getByText(/^Your clock-in at .+ is saved/)).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel("Why?").fill("No signal in the basement");
  await page.getByRole("button", { name: "Send clock-in" }).click();
  await expect(page.getByText(/^Your clock-out at .+ is saved/)).toBeVisible();
  await page.getByLabel("Why?").fill("Still no signal on the way out");
  await page.getByRole("button", { name: "Send clock-out" }).click();
  await expect(
    page.getByText(/Your hours go to the business to approve\./),
  ).toBeVisible();

  const { data: events } = await serviceClient()
    .from("attendance_events")
    .select("kind, occurred_at, offline, reason")
    .eq("assignment_id", (await assignmentOf(shift.shiftId, shift.workerId))!)
    .order("occurred_at");
  expect(
    events!.map(({ kind, offline, reason }) => ({ kind, offline, reason })),
  ).toEqual([
    { kind: "clock_in", offline: true, reason: "No signal in the basement" },
    {
      kind: "clock_out",
      offline: true,
      reason: "Still no signal on the way out",
    },
  ]);
  for (const event of events!) {
    const at = Date.parse(event.occurred_at);
    expect(at).toBeGreaterThanOrEqual(before - 1000);
    expect(at).toBeLessThanOrEqual(saved);
  }
});

async function assignmentOf(shiftId: string, workerId: string) {
  const { data } = await serviceClient()
    .from("assignments")
    .select("id")
    .eq("shift_id", shiftId)
    .eq("worker_id", workerId)
    .single();
  return data?.id as string | undefined;
}

async function profileOf(workerId: string) {
  const { data } = await serviceClient()
    .from("workers")
    .select("profile_id")
    .eq("id", workerId)
    .single();
  return data!.profile_id as string;
}

async function eventsOf(assignmentId: string) {
  const { data } = await serviceClient()
    .from("attendance_events")
    .select("kind, occurred_at, offline, reason")
    .eq("assignment_id", assignmentId)
    .order("occurred_at");
  return (data ?? []).map((event) => ({
    ...event,
    occurred_at: Date.parse(event.occurred_at as string),
  }));
}

/** A clock-in or clock-out saved on the phone earlier, as the app keeps it. */
function savedClock(
  shift: { jobId: string },
  assignmentId: string,
  userId: string,
  kind: "clock_in" | "clock_out",
  at: number,
  reason: string,
) {
  return {
    kind,
    occurredAt: new Date(at).toISOString(),
    lat: null,
    lng: null,
    accuracy: null,
    reason,
    offline: true,
    jobId: shift.jobId,
    assignmentId,
    userId,
  };
}

async function putOnPhone(page: Page, saved: object[]) {
  await page.evaluate(
    (items) => localStorage.setItem("clock-queue", JSON.stringify(items)),
    saved,
  );
}

const onPhone = (page: Page) =>
  page.evaluate(() => localStorage.getItem("clock-queue"));

// Codex re-check: on a shared phone, the next worker's pages sent the last
// worker's saved clock-in, which the server refused, and it was lost.
test("a clock-in saved on a shared phone waits for its own worker", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const shift = await shiftOnNow("Fatima Al-Sayed");
  const assignmentId = (await assignmentOf(shift.shiftId, shift.workerId))!;
  const at = Date.now() - 60_000;
  const saved = [
    savedClock(
      shift,
      assignmentId,
      await profileOf(shift.workerId),
      "clock_in",
      at,
      "No signal at the gate",
    ),
  ];

  // Hannah uses the phone next, for her own shift on now: it's left alone.
  const hers = await shiftOnNow("Hannah Schmidt");
  await signInAsDemo(page, "Hannah Schmidt");
  await putOnPhone(page, saved);
  await page.goto(`/worker/shifts/${hers.jobId}`);
  await expect(page.getByRole("button", { name: "Clock in" })).toBeVisible();
  await page.waitForTimeout(3_000);
  expect(await onPhone(page)).toBe(JSON.stringify(saved));
  expect(await eventsOf(assignmentId)).toEqual([]);

  // Back on it, Fatima's goes, with its time.
  await page.context().clearCookies();
  await signInAsDemo(page, "Fatima Al-Sayed");
  await expect(page.getByText(/^Clocked in at/).first()).toBeVisible();
  expect(await eventsOf(assignmentId)).toEqual([
    {
      kind: "clock_in",
      occurred_at: at,
      offline: true,
      reason: "No signal at the gate",
    },
  ]);
  expect(await onPhone(page)).toBe("[]");
});

// Codex re-check: a page left open from before someone else signed in sent
// the first worker's saved clock-in as the second, and it was lost.
test("a page left open after someone else signs in keeps its worker's clock-in", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const shift = await shiftOnNow("Fatima Al-Sayed");
  const assignmentId = (await assignmentOf(shift.shiftId, shift.workerId))!;
  const at = Date.now() - 60_000;
  const saved = [
    savedClock(
      shift,
      assignmentId,
      await profileOf(shift.workerId),
      "clock_in",
      at,
      "No signal at the gate",
    ),
  ];
  await signInAsDemo(page, "Fatima Al-Sayed");
  await expect(page.getByRole("heading", { name: "Hi Fatima" })).toBeVisible();

  // Hannah signs in from another tab, where Fatima's clock-in is saved.
  await page.context().clearCookies();
  const other = await page.context().newPage();
  await signInAsDemo(other, "Hannah Schmidt");
  await putOnPhone(other, saved);

  // Fatima's page hides itself, and reloads as Hannah's.
  await expect(page.getByRole("heading", { name: "Hi Hannah" })).toBeVisible();
  expect(await onPhone(page)).toBe(JSON.stringify(saved));
  expect(await eventsOf(assignmentId)).toEqual([]);
  await other.close();

  // Back on it, Fatima's goes once, with its time.
  await page.context().clearCookies();
  await signInAsDemo(page, "Fatima Al-Sayed");
  await expect(page.getByText(/^Clocked in at/).first()).toBeVisible();
  expect(await eventsOf(assignmentId)).toEqual([
    {
      kind: "clock_in",
      occurred_at: at,
      offline: true,
      reason: "No signal at the gate",
    },
  ]);
  expect(await onPhone(page)).toBe("[]");
});

/** Someone's session, signed in on another browser, to put on this one. */
async function sessionOf(browser: Browser, name: string) {
  const elsewhere = (await pageAs(browser, name)).context();
  const session = (await elsewhere.cookies()).filter((cookie) =>
    /^sb-.+-auth-token/.test(cookie.name),
  );
  await elsewhere.close();
  return session;
}

// Codex pre-pilot re-check: a tap on a page left open from before someone
// else signed in was kept as the first worker's clock-in, to go once they
// were back, whoever tapped. Now the page doesn't take it, with signal or
// without, and hides itself as soon as it sees (Codex focused re-check).
test("a page left open after someone else signs in hides itself, and a tap before then isn't taken", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const shift = await shiftOnNow("Fatima Al-Sayed");
  const assignmentId = (await assignmentOf(shift.shiftId, shift.workerId))!;
  await standAt(page, shift.site);
  await page.clock.install();
  await signInAsDemo(page, "Fatima Al-Sayed");
  await page.goto(`/worker/shifts/${shift.jobId}`);
  const clockIn = page.getByRole("button", { name: "Clock in" });
  await expect(clockIn).toBeVisible();
  // What only she, as the worker booked, can see.
  const onNow = page.getByRole("heading", { name: /^On now:/ });
  await expect(onNow).toBeVisible();

  // Without signal, Hannah signs in on the phone, and Fatima's page taps
  // before it next looks at who's signed in.
  const hannah = await sessionOf(browser, "Hannah Schmidt");
  await page.clock.pauseAt(Date.now() + 1_000);
  await page.context().setOffline(true);
  await page.context().clearCookies({ name: /^sb-.+-auth-token/ });
  await page.context().addCookies(hannah);
  await clockIn.click();

  // The tap isn't taken, and within seconds the page hides. With signal,
  // it loads as Hannah's.
  await page.clock.resume();
  await expect(
    page.getByText(
      "Someone else is signed in now, so this page is out of date.",
    ),
  ).toBeVisible();
  expect(await onPhone(page)).toBeNull();
  await expect(
    page.getByRole("heading", {
      name: "Someone else has signed in on this device",
    }),
  ).toBeVisible();
  await expect(
    page.getByText(/Connect to the internet to carry on\.$/),
  ).toBeVisible();
  await expect(onNow).toBeHidden();
  await expectAccessible(page);
  await page.context().setOffline(false);
  await expect(
    page.getByRole("heading", {
      name: "Someone else has signed in on this device",
    }),
  ).toBeHidden();
  await pageLoaded(page);
  await expect(onNow).toBeHidden();
  await expect(clockIn).toBeHidden();
  expect(await onPhone(page)).toBeNull();
  expect(await eventsOf(assignmentId)).toEqual([]);
});

test("a page left open after signing out in another tab hides itself, and a tap before then isn't taken", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const shift = await shiftOnNow("Fatima Al-Sayed");
  const assignmentId = (await assignmentOf(shift.shiftId, shift.workerId))!;
  await standAt(page, shift.site);
  await page.clock.install();
  await signInAsDemo(page, "Fatima Al-Sayed");
  await page.goto(`/worker/shifts/${shift.jobId}`);
  const clockIn = page.getByRole("button", { name: "Clock in" });
  await expect(clockIn).toBeVisible();

  // She signs out in another tab (its button is tested in notifications),
  // and taps here before the page next looks.
  await page.clock.pauseAt(Date.now() + 1_000);
  const signedOut = await page
    .context()
    .request.post(new URL("/auth/sign-out", page.url()).toString(), {
      maxRedirects: 0,
    });
  expect(signedOut.status()).toBe(303);
  await page.context().setOffline(true);
  await clockIn.click();

  // The tap isn't taken, and within seconds the page hides, asking them to
  // sign in again.
  await page.clock.resume();
  await expect(
    page.getByText("You've been signed out, so this page is out of date."),
  ).toBeVisible();
  expect(await onPhone(page)).toBeNull();
  await expect(
    page.getByRole("heading", { name: "You've signed out on this device" }),
  ).toBeVisible();
  await expect(clockIn).toBeHidden();
  await expectAccessible(page);
  await page.context().setOffline(false);
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.waitForURL(
    (url) =>
      url.pathname === "/login" &&
      url.searchParams.get("next") === `/worker/shifts/${shift.jobId}`,
  );
  expect(await eventsOf(assignmentId)).toEqual([]);
});

// Codex focused re-check: when the phone couldn't read who was signed in,
// a tap the server turned away as someone else's was kept for the worker
// the page was for. Now it's kept only when the phone says it's them, and
// the page hides within seconds, as it can't tell whose it is (Codex
// follow-up, 69).
test("a page that can't tell who's signed in hides itself, and a tap the server turns away isn't kept", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const shift = await shiftOnNow("Fatima Al-Sayed");
  const assignmentId = (await assignmentOf(shift.shiftId, shift.workerId))!;
  await standAt(page, shift.site);
  await page.clock.install();
  await signInAsDemo(page, "Fatima Al-Sayed");
  await page.goto(`/worker/shifts/${shift.jobId}`);
  const clockIn = page.getByRole("button", { name: "Clock in" });
  await expect(clockIn).toBeVisible();
  const onNow = page.getByRole("heading", { name: /^On now:/ });
  await expect(onNow).toBeVisible();

  // This page can't make sense of the session cookie, so it can't see
  // who's signed in, and Hannah signs in from another tab. Fatima taps
  // before the page next looks.
  await page.clock.pauseAt(Date.now() + 1_000);
  const session = (await page.context().cookies()).find((cookie) =>
    /^sb-.+-auth-token/.test(cookie.name),
  );
  const name = session!.name.replace(/\.\d+$/, "");
  await page.evaluate((name) => {
    Object.defineProperty(document, "cookie", {
      configurable: true,
      get: () => `${name}=not-a-session`,
      set: () => {},
    });
  }, name);
  await page.context().clearCookies();
  const other = await page.context().newPage();
  await signInAsDemo(other, "Hannah Schmidt");
  await other.close();

  const answered = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      !!response.request().headers()["next-action"],
  );
  await clockIn.click();
  await answered;

  // The server turned it away, so it isn't kept, and within seconds the
  // page hides, asking them to sign in again. (Messages show on the page's
  // clock, so once it runs again.)
  await page.clock.resume();
  await expect(
    page.getByText(
      "We couldn't tell who's signed in on this phone, so this hasn't gone. Sign in again, then try again.",
    ),
  ).toBeVisible();
  expect(await onPhone(page)).toBeNull();
  await expect(
    page.getByRole("heading", {
      name: "We can't tell who's signed in on this device",
    }),
  ).toBeVisible();
  await expect(onNow).toBeHidden();
  await expect(clockIn).toBeHidden();
  await expectAccessible(page);
  expect(await onPhone(page)).toBeNull();
  expect(await eventsOf(assignmentId)).toEqual([]);

  // Signing in alone could bring this page straight back, as our server
  // still knows Hannah here, so it's signing out first, which works while
  // the phone still can't read who's signed in, on any page (Codex's
  // review of the follow-up, 76).
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveCount(0);
  const unreadable = await page.addInitScript((name) => {
    Object.defineProperty(document, "cookie", {
      configurable: true,
      get: () => `${name}=not-a-session`,
      set: () => {},
    });
  }, name);
  await page
    .getByRole("button", { name: "Sign out and sign in again" })
    .click();
  await page.waitForURL(
    (url) =>
      url.pathname === "/login" &&
      url.searchParams.get("next") === `/worker/shifts/${shift.jobId}`,
  );
  await expect(page.getByLabel("Email address")).toBeEditable();
  await expect(
    page.getByRole("button", { name: "Email me a code" }),
  ).toBeEnabled();

  // Signing out cleared what the phone couldn't read, and she's back.
  await unreadable.dispose();
  await signInAsDemo(page, "Fatima Al-Sayed");
  await page.goto(`/worker/shifts/${shift.jobId}`);
  await expect(onNow).toBeVisible();
  await expect(clockIn).toBeEnabled();
});

// Codex follow-up (70): a page hidden when its worker signed out in
// another tab stayed hidden once they'd signed back in.
test("a page hidden after signing out comes back once they sign in again", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const shift = await shiftOnNow("Fatima Al-Sayed");
  await signInAsDemo(page, "Fatima Al-Sayed");
  await page.goto(`/worker/shifts/${shift.jobId}`);
  const onNow = page.getByRole("heading", { name: /^On now:/ });
  await expect(onNow).toBeVisible();

  // She signs out in another tab, and this page hides.
  const signedOut = await page
    .context()
    .request.post(new URL("/auth/sign-out", page.url()).toString(), {
      maxRedirects: 0,
    });
  expect(signedOut.status()).toBe(303);
  await expect(
    page.getByRole("heading", { name: "You've signed out on this device" }),
  ).toBeVisible();
  await expect(onNow).toBeHidden();

  // She signs back in there, and this page comes back by itself.
  const other = await page.context().newPage();
  await signInAsDemo(other, "Fatima Al-Sayed");
  await other.close();
  await expect(onNow).toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByRole("heading", { name: "You've signed out on this device" }),
  ).toBeHidden();
});

// Codex re-check: one that couldn't go while the phone had signal waited
// for the next tap or for the signal to drop and come back.
test("a clock-in that couldn't go is tried again without another tap", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const shift = await shiftOnNow("Fatima Al-Sayed");
  await standAt(page, shift.site);
  await page.clock.install();
  await signInAsDemo(page, "Fatima Al-Sayed");
  await page.goto(`/worker/shifts/${shift.jobId}`);
  await expect(page.getByRole("heading", { name: /^On now:/ })).toBeVisible();

  // The tap's send and the one straight after don't reach us.
  let lost = 0;
  await page.route(`**/worker/shifts/${shift.jobId}`, (route) => {
    if (route.request().method() === "POST" && lost < 2) {
      lost += 1;
      return route.abort("connectionreset");
    }
    return route.continue();
  });
  await page.getByRole("button", { name: "Clock in" }).click();
  await expect(
    page.getByText(
      /^Clock-in at \d+:\d\d [ap]m saved on your phone\. We'll keep trying to send it\./,
    ),
  ).toBeVisible();
  await expect.poll(() => lost).toBe(2);

  // Half a minute later it goes.
  await page.clock.fastForward("00:31");
  await expect(page.getByText(/^Clocked in at/).first()).toBeVisible();
  const assignmentId = (await assignmentOf(shift.shiftId, shift.workerId))!;
  expect(
    (await eventsOf(assignmentId)).map(({ kind, offline }) => ({
      kind,
      offline,
    })),
  ).toEqual([{ kind: "clock_in", offline: true }]);
});

/** The phone puts the page away, or shows it again. */
async function shown(page: Page, visible: boolean) {
  await page.evaluate((visible) => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => (visible ? "visible" : "hidden"),
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, visible);
}

// Codex focused re-check: a page shown again after a while without signal
// kept the clock button of the shift before, even once the signal came
// back, and a tap could land before a refresh was in.
test("a page away a while refreshes once there's signal, and its button names the shift's day", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const service = serviceClient();
  const shift = await shiftOnNow("Fatima Al-Sayed");
  const assignmentId = (await assignmentOf(shift.shiftId, shift.workerId))!;
  const { data: row } = await service
    .from("shifts")
    .select("starts_at")
    .eq("id", shift.shiftId)
    .single();
  const day = formatDayShort(row!.starts_at, "Australia/Sydney");
  const clockedElsewhere = (kind: "clock_in" | "clock_out") =>
    service.from("attendance_events").insert({
      assignment_id: assignmentId,
      kind,
      occurred_at: new Date().toISOString(),
      inside_geofence: true,
      distance_m: 0,
    });
  await page.clock.install();
  await signInAsDemo(page, "Fatima Al-Sayed");
  await page.goto(`/worker/shifts/${shift.jobId}`);
  // Greyed out until the page is ready.
  await expect(
    page.getByRole("button", { name: `Clock in: ${day}` }),
  ).toBeEnabled();

  // Away eleven minutes, back with signal: the page as it is now.
  await shown(page, false);
  await clockedElsewhere("clock_in");
  await page.clock.fastForward("11:00");
  await shown(page, true);
  const clockOut = page.getByRole("button", { name: `Clock out: ${day}` });
  await expect(clockOut).toBeVisible();

  // Away again, back without signal: the page waits.
  await shown(page, false);
  await clockedElsewhere("clock_out");
  await page.clock.fastForward("11:00");
  await page.context().setOffline(true);
  await shown(page, true);
  await page.waitForTimeout(1_000);
  await expect(clockOut).toBeEnabled();

  // The signal comes back: it refreshes, and the button waits meanwhile.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.pathname === `/worker/shifts/${shift.jobId}`,
    async (route) => {
      if (route.request().headers()["rsc"]) await held;
      await route.continue();
    },
  );
  await page.context().setOffline(false);
  await expect(clockOut).toBeDisabled();
  release();
  await expect(page.getByText(/Clocked out at \d+:\d\d [ap]m\./)).toBeVisible();
  await expect(clockOut).toBeHidden();
});

/**
 * Fatima's shifts at the Blacktown office on two days running, the first
 * started an hour ago, with "overnight" to make the second the one on now.
 */
async function twoDaysRunning() {
  const job = await postTestJob({
    business: "Westside Cleaning",
    site: "Blacktown office tower",
    category: "Commercial cleaner",
    fillMode: "auto",
    days: 2,
  });
  posted.push(job.jobId);
  const [first, second] = job.shiftIds as [string, string];
  const { workerId } = await bookTestWorker(first, "Fatima Al-Sayed");
  await bookTestWorker(second, "Fatima Al-Sayed");
  await moveShift(first, -1);
  await moveShift(second, 23);
  const service = serviceClient();
  const heading = async (shiftId: string) => {
    const { data } = await service
      .from("shifts")
      .select("starts_at, ends_at")
      .eq("id", shiftId)
      .single();
    const zone = "Australia/Sydney";
    return `On now: ${formatDayShort(data!.starts_at, zone)}, ${formatTime(data!.starts_at, zone)} – ${formatTime(data!.ends_at, zone)}`;
  };
  const { data: site } = await service
    .from("sites")
    .select("lat, lng")
    .eq("name", "Blacktown office tower")
    .single();
  return {
    jobId: job.jobId,
    first: (await assignmentOf(first, workerId))!,
    second: (await assignmentOf(second, workerId))!,
    firstHeading: await heading(first),
    site: { latitude: Number(site!.lat), longitude: Number(site!.lng) },
    /** A day on: the first finished yesterday, the second started now. */
    overnight: async () => {
      await moveShift(first, -25);
      await moveShift(second, -0.1);
      return heading(second);
    },
  };
}

// Codex's review of the follow-up (77): a page hidden when its worker
// signed out elsewhere, and brought back without signal after they'd signed
// in again, kept the clock button of the shift it was loaded with, even
// once the signal came back the next day.
test("a page brought back without signal moves on to the shift on now once there's signal", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const days = await twoDaysRunning();
  await standAt(page, days.site);
  await page.clock.install();
  await signInAsDemo(page, "Fatima Al-Sayed");
  await page.goto(`/worker/shifts/${days.jobId}`);
  const clockIn = page.getByRole("button", { name: /^Clock in/ });
  await expect(
    page.getByRole("heading", { name: days.firstHeading }),
  ).toBeVisible();
  await expect(clockIn).toBeEnabled();

  // She signs out in another tab, and this page hides.
  const signedOut = await page
    .context()
    .request.post(new URL("/auth/sign-out", page.url()).toString(), {
      maxRedirects: 0,
    });
  expect(signedOut.status()).toBe(303);
  await expect(
    page.getByRole("heading", { name: "You've signed out on this device" }),
  ).toBeVisible();

  // She signs in again there, the phone puts this tab away overnight, and
  // she opens it the next day without signal: it comes back as it was, and
  // its button still works.
  await page.clock.pauseAt(Date.now() + 1_000);
  await page.context().addCookies(await sessionOf(browser, "Fatima Al-Sayed"));
  const secondHeading = await days.overnight();
  await page.context().setOffline(true);
  await page.clock.fastForward("11:00");
  await page.clock.resume();
  await expect(
    page.getByRole("heading", { name: days.firstHeading }),
  ).toBeVisible();
  await expect(clockIn).toBeEnabled();

  // The signal comes back: the page moves on to today's shift, and that's
  // the one she clocks in to.
  await page.context().setOffline(false);
  await expect(
    page.getByRole("heading", { name: secondHeading }),
  ).toBeVisible();
  await clockIn.click();
  await expect(page.getByText(/^Clocked in at/).first()).toBeVisible();
  expect((await eventsOf(days.second)).map((event) => event.kind)).toEqual([
    "clock_in",
  ]);
  expect(await eventsOf(days.first)).toEqual([]);
});

// Codex's review of the follow-up (77): a page whose code started late, as
// when the phone puts it away while it's still loading, didn't know how old
// it was.
test("a page that starts late moves on to the shift on now", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const days = await twoDaysRunning();
  await page.clock.install();
  await signInAsDemo(page, "Fatima Al-Sayed");

  // The page arrives, but its code waits while the phone is put away for
  // eleven minutes, overnight here.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) =>
      url.pathname.startsWith("/_next/static/") && url.pathname.endsWith(".js"),
    async (route) => {
      await held;
      await route.continue();
    },
  );
  await page.goto(`/worker/shifts/${days.jobId}`, { waitUntil: "commit" });
  await expect(
    page.getByRole("heading", { name: days.firstHeading }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Clock in/ })).toBeDisabled();
  const secondHeading = await days.overnight();
  await page.clock.fastForward("11:00");

  // Its code starts, and the page moves on to today's shift.
  release();
  await expect(
    page.getByRole("heading", { name: secondHeading }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: days.firstHeading }),
  ).toBeHidden();
  await expect(page.getByRole("button", { name: /^Clock in/ })).toBeEnabled();
});

// Codex re-check: one saved on the phone that the server wanted a reason
// for could no longer be sent once the shift had been over 12 hours.
test("a clock-out saved on the phone goes after the shift, asking why from any page", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const hour = 3_600_000;
  const service = serviceClient();
  const shift = await shiftOnNow("Hannah Schmidt");
  // Rostered till twelve and a half hours ago, clocked in at the start.
  const end = Date.now() - 12.5 * hour;
  const { error } = await service
    .from("shifts")
    .update({
      starts_at: new Date(end - 4 * hour).toISOString(),
      ends_at: new Date(end).toISOString(),
    })
    .eq("id", shift.shiftId);
  expect(error).toBeNull();
  const assignmentId = (await assignmentOf(shift.shiftId, shift.workerId))!;
  await service.from("attendance_events").insert({
    assignment_id: assignmentId,
    kind: "clock_in",
    occurred_at: new Date(end - 4 * hour).toISOString(),
    inside_geofence: true,
    distance_m: 0,
  });

  // The clock-out at the finish, kept without signal or location.
  await signInAsDemo(page, "Hannah Schmidt");
  await putOnPhone(page, [
    savedClock(
      shift,
      assignmentId,
      await profileOf(shift.workerId),
      "clock_out",
      end,
      "",
    ),
  ]);
  await page.goto("/worker/timesheets");
  await expect(
    page.getByText(
      /^Your clock-out is saved on your phone, but needs a reason before we can send it\./,
    ),
  ).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("link", { name: "Open the shift" }).click();
  await expect(
    page.getByText(
      /^Your clock-out at \d+:\d\d [ap]m on \w{3} \d+ \w{3} is saved on your phone\./,
    ),
  ).toBeVisible();
  await page.getByLabel("Why?").fill("No signal in the car park");
  await page.getByRole("button", { name: "Send clock-out" }).click();
  await expect(page.getByText(/^Clocked out at/).first()).toBeVisible();
  expect((await eventsOf(assignmentId)).at(-1)).toEqual({
    kind: "clock_out",
    occurred_at: end,
    offline: true,
    reason: "No signal in the car park",
  });
  const { data: sheet } = await service
    .from("timesheets")
    .select("status")
    .eq("assignment_id", assignmentId)
    .single();
  expect(sheet?.status).toBe("submitted");
});

// The rest between shifts (owner, 16/12/2026): a worker who finishes late is
// told what start gives them 10 hours off, and so is the next business.
test("a worker who clocks out late hears when to start their next shift, and so does its business", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const hour = 3_600_000;
  const service = serviceClient();
  const shift = await shiftOnNow("Hannah Schmidt");
  // Their next shift, booked first and moved once booked.
  const next = await postTestJob({
    business: "Westside Cleaning",
    site: "Blacktown office tower",
    category: "Commercial cleaner",
    fillMode: "auto",
  });
  posted.push(next.jobId);
  await bookTestWorker(next.shiftId, "Hannah Schmidt");

  // Rostered from 5 hours ago till an hour ago, with the next shift 10 hours
  // after that, and clocked in at the start.
  const now = Date.now();
  const rosteredEnd = now - hour;
  const nextStart = rosteredEnd + 10 * hour;
  for (const [shiftId, from, to] of [
    [shift.shiftId, now - 5 * hour, rosteredEnd],
    [next.shiftId, nextStart, nextStart + 4 * hour],
  ] as const) {
    const { error } = await service
      .from("shifts")
      .update({
        starts_at: new Date(from).toISOString(),
        ends_at: new Date(to).toISOString(),
      })
      .eq("id", shiftId);
    expect(error).toBeNull();
  }
  const assignmentId = (await assignmentOf(shift.shiftId, shift.workerId))!;
  const { error } = await service.from("attendance_events").insert({
    assignment_id: assignmentId,
    kind: "clock_in",
    occurred_at: new Date(now - 5 * hour).toISOString(),
    inside_geofence: true,
    distance_m: 0,
  });
  expect(error).toBeNull();

  // They clock out an hour late.
  await standAt(page, shift.site);
  await signInAsDemo(page, "Hannah Schmidt");
  await page.goto(`/worker/shifts/${shift.jobId}`);
  await page.getByRole("button", { name: "Clock out" }).click();
  await expect(
    page.getByText(/Your hours go to the business to approve\./),
  ).toBeVisible();

  const { data: sheet } = await service
    .from("timesheets")
    .select("finish_at")
    .eq("assignment_id", assignmentId)
    .single();
  const rested = new Date(Date.parse(sheet!.finish_at as string) + 10 * hour);
  const from =
    sydneyDateKey(rested) === sydneyDateKey(new Date(nextStart))
      ? formatTime(rested)
      : `${formatDayShort(rested)}, ${formatTime(rested)}`;

  // One message each for this booking, the worker's newest in their inbox.
  const nextBooking = await assignmentOf(next.shiftId, shift.workerId);
  const { data: messages } = await service
    .from("notifications")
    .select("template, title, body")
    .in("dedupe_key", [
      `short_rest_worker:${nextBooking}`,
      `short_rest_business:${nextBooking}`,
    ])
    .order("template");
  expect(messages!.map((message) => message.title)).toEqual([
    "Hannah S. needs a later start at Blacktown office tower",
    "Less than 10 hours before your next shift",
  ]);
  expect(messages![0]!.body).toContain(
    `If you can, start them at ${from} or later.`,
  );
  await page.goto("/worker/notifications");
  const told = page
    .getByRole("main")
    .getByRole("listitem")
    .filter({ hasText: "Less than 10 hours before your next shift" })
    .first();
  await expect(told).toContainText(
    `To have 10 hours off, start it at ${from} or later: we've let Westside Cleaning know.`,
  );
});

test("a worker reports a safety issue and admins hear straight away", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const since = new Date().toISOString();
  const shift = await shiftOnNow("Priya Patel");
  await signInAsDemo(page, "Priya Patel");
  await page.goto(`/worker/shifts/${shift.jobId}`);
  await page.getByRole("link", { name: "Report a safety issue" }).click();
  await expect(
    page.getByRole("heading", { name: "Report a safety issue" }),
  ).toBeVisible();
  await expectAccessible(page);
  await page
    .getByLabel("What's wrong?")
    .fill("Water pooling under a live power board on level 3.");
  await page.locator("#photo").setInputFiles("scripts/seed/assets/photo-1.jpg");
  await expect(
    page
      .locator("#photo")
      .locator("..")
      .getByText(/^Uploaded/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Send to our team" }).click();
  await expect(
    page.getByText(/We've told our team about the safety issue/),
  ).toBeVisible();

  const { data: emails } = await serviceClient()
    .from("dev_outbox")
    .select("subject")
    .eq("channel", "email")
    .gte("created_at", since)
    .like("subject", "Safety issue at Blacktown office tower%");
  expect(emails?.length).toBeGreaterThan(0);

  // Our team sees the photo, and viewing it is in the audit log (brief §4.9).
  const { data: flag } = await serviceClient()
    .from("admin_flags")
    .select("id")
    .eq("kind", "safety")
    .eq("assignment_id", (await assignmentOf(shift.shiftId, shift.workerId))!)
    .single();
  await page.context().clearCookies();
  await signInAsDemo(page, "Alex Morgan");
  await page.goto(`/admin/queues/${flag!.id}`);
  await expect(page.getByRole("img", { name: "Photo 1" })).toBeVisible();
  await page.goto("/admin/audit?table=safety_reports&kind=views");
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: "Viewed safety photos: Safety report" })
      .filter({ hasText: "Priya Patel" })
      .first(),
  ).toBeVisible();
});

test("the business hears when someone hasn't clocked in, and can confirm they're there", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const since = new Date().toISOString();
  const shift = await shiftOnNow("Hannah Schmidt");
  await moveShift(shift.shiftId, -0.75);

  const response = await request.get("/api/cron/attendance", {
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  expect(response.status()).toBe(200);
  const { data: emails } = await serviceClient()
    .from("dev_outbox")
    .select("subject")
    .eq("channel", "email")
    .gte("created_at", since)
    .eq(
      "subject",
      "Hannah Schmidt hasn't clocked in at Blacktown office tower",
    );
  expect(emails).toHaveLength(1);

  await signInAsDemo(page, "Sofia Rossi");
  await page.goto(`/business/jobs/${shift.jobId}`);
  await expect(page.getByText(/not clocked in yet\./)).toBeVisible();
  await page.getByRole("button", { name: "They're here" }).click();
  await expect(
    page.getByText("Arrival confirmed", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/arrival confirmed for \d+:\d\d [ap]m/),
  ).toBeVisible();
});
