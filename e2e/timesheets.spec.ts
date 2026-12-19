import { expect, test } from "@playwright/test";

import {
  formatDayShort,
  formatTime,
  fromSydneyTime,
  sydneyDateKey,
} from "../src/lib/format";
import {
  bookTestWorker,
  expectAccessible,
  moveShift,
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

type Person = { name: string; clockIn?: boolean; clockOut?: boolean };

/**
 * A Westside Cleaning shift that ran from four hours ago to two hours ago,
 * with each person clocked in a couple of minutes after the start and out a
 * few minutes before the end, unless told otherwise.
 */
async function workedShift(people: Person[]) {
  const job = await postTestJob({
    business: "Westside Cleaning",
    site: "Blacktown office tower",
    category: "Commercial cleaner",
    fillMode: "auto",
    headcount: people.length,
  });
  posted.push(job.jobId);
  const booked = [];
  for (const person of people) {
    booked.push({
      ...person,
      ...(await bookTestWorker(job.shiftId, person.name)),
    });
  }
  await moveShift(job.shiftId, -4);
  const service = serviceClient();
  const { data: shift } = await service
    .from("shifts")
    .select("starts_at, ends_at")
    .eq("id", job.shiftId)
    .single();
  const startsAt = new Date(shift!.starts_at);
  const endsAt = new Date(shift!.ends_at);
  const bookings = [];
  for (const person of booked) {
    const { data: assignment } = await service
      .from("assignments")
      .select("id")
      .eq("shift_id", job.shiftId)
      .eq("worker_id", person.workerId)
      .single();
    const events = [
      ...(person.clockIn === false
        ? []
        : [{ kind: "clock_in", at: startsAt.getTime() + 2 * 60_000 }]),
      ...(person.clockIn === false || person.clockOut === false
        ? []
        : [{ kind: "clock_out", at: endsAt.getTime() - 3 * 60_000 }]),
    ];
    if (events.length > 0) {
      const { error } = await service.from("attendance_events").insert(
        events.map((event) => ({
          assignment_id: assignment!.id,
          kind: event.kind,
          occurred_at: new Date(event.at).toISOString(),
          inside_geofence: true,
          distance_m: 0,
        })),
      );
      expect(error).toBeNull();
    }
    bookings.push({ ...person, assignmentId: assignment!.id as string });
  }
  return { ...job, startsAt, endsAt, day: formatDayShort(startsAt), bookings };
}

async function timesheetFor(assignmentId: string) {
  const { data } = await serviceClient()
    .from("timesheets")
    .select("*, timesheet_costs(pay_cents, bill_cents)")
    .eq("assignment_id", assignmentId)
    .maybeSingle();
  return data;
}

/** A Wednesday (yyyy-mm-dd, Sydney) two to three weeks ago, before any recent pay run. */
function aWednesdayAgo(): string {
  const date = new Date(`${sydneyDateKey(new Date())}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 14);
  while (date.getUTCDay() !== 3) date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

test("a worker sees how their pay adds up, overtime and meal allowance included", async ({
  page,
}) => {
  test.setTimeout(120_000);
  // A long Wednesday for a commercial cleaner: 7 am to 5:30 pm with a
  // 30-minute break is 10 hours, so under the cleaning award 7.6 are at the
  // ordinary rate, 2 at the overtime rate and 0.4 at the later one. Over 2
  // hours of overtime, the award pays a meal allowance, which we pay whether
  // or not the overtime was booked ahead (owner, 16/12/2026).
  const job = await postTestJob({
    business: "Westside Cleaning",
    site: "Blacktown office tower",
    category: "Commercial cleaner",
    fillMode: "auto",
  });
  posted.push(job.jobId);
  const { workerId } = await bookTestWorker(job.shiftId, "Hannah Schmidt");
  const day = aWednesdayAgo();
  const start = fromSydneyTime(day, "07:00").toISOString();
  const end = fromSydneyTime(day, "17:30").toISOString();
  const service = serviceClient();
  await service
    .from("shifts")
    .update({ starts_at: start, ends_at: end, break_minutes: 30 })
    .eq("id", job.shiftId);
  const { data: booking } = await service
    .from("assignments")
    .select("id")
    .eq("shift_id", job.shiftId)
    .eq("worker_id", workerId)
    .single();
  const { error } = await service.from("attendance_events").insert(
    [
      { kind: "clock_in", occurred_at: start },
      { kind: "clock_out", occurred_at: end },
    ].map((event) => ({
      ...event,
      assignment_id: booking!.id,
      inside_geofence: true,
      distance_m: 0,
    })),
  );
  expect(error).toBeNull();
  const sheet = await timesheetFor(booking!.id);

  // The business approves the hours, which works out the pay.
  await signInAsDemo(page, "Sofia Rossi");
  await page.goto(`/business/timesheets/${sheet!.id}`);
  await page.getByRole("button", { name: "Approve these hours" }).click();
  await expect(page.getByText("Hours approved")).toBeVisible();

  // The worker sees the hours at each rate, with the overtime.
  await page.context().clearCookies();
  await signInAsDemo(page, "Hannah Schmidt");
  await page.goto(`/worker/timesheets/${sheet!.id}`);
  const items = page
    .getByRole("list")
    .filter({ hasText: "Ordinary hours" })
    .getByRole("listitem");
  await expect(items).toHaveCount(4);
  for (const [index, name, hours, pay] of [
    [0, "Ordinary hours", "7.6 h at $34.35 an hour", "$261.06"],
    [1, "Overtime", "2 h at $48.09 an hour", "$96.18"],
    [2, "Overtime, later hours", "0.4 h at $61.83 an hour", "$24.73"],
  ] as const) {
    await expect(
      items.nth(index).getByText(name, { exact: true }),
    ).toBeVisible();
    await expect(items.nth(index)).toContainText(hours);
    await expect(items.nth(index)).toContainText(pay);
  }
  await expect(
    items.nth(3).getByText("Meal allowance", { exact: true }),
  ).toBeVisible();
  await expect(items.nth(3)).toContainText("$17.53");
  await expectAccessible(page);
});

test("the business approves workers' hours in one go", async ({ page }) => {
  test.setTimeout(90_000);
  const shift = await workedShift([
    { name: "Hannah Schmidt" },
    { name: "Fatima Al-Sayed" },
  ]);
  const ours = await Promise.all(
    shift.bookings.map(async (b) => (await timesheetFor(b.assignmentId))!.id),
  );
  await signInAsDemo(page, "Sofia Rossi");
  await page.goto("/business/timesheets");
  await expect(page.getByRole("heading", { name: "To approve" })).toBeVisible();
  await expectAccessible(page);

  // Untick anything else waiting, from the demo data or earlier runs (the
  // same people can have hours on the same day, so go by the timesheet).
  for (const box of await page.getByRole("checkbox").all()) {
    const id = (await box.getAttribute("id"))?.replace(/^timesheet-/, "");
    if (!ours.includes(id ?? "")) await box.uncheck();
  }
  await page.getByRole("button", { name: "Approve 2 timesheets" }).click();
  await expect(page.getByText("2 timesheets approved")).toBeVisible();

  for (const booking of shift.bookings) {
    const sheet = await timesheetFor(booking.assignmentId);
    expect(sheet?.status).toBe("approved");
    // Costed with the booking's rates.
    expect(sheet?.timesheet_costs?.bill_cents).toBeGreaterThan(0);
  }
});

test("the business changes hours, the worker queries them, and an admin settles it", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const since = new Date().toISOString();
  const shift = await workedShift([{ name: "Priya Patel" }]);
  const [booking] = shift.bookings;
  const sheet = await timesheetFor(booking!.assignmentId);
  expect(sheet?.status).toBe("submitted");

  await signInAsDemo(page, "Sofia Rossi");
  await page.goto(`/business/timesheets/${sheet!.id}`);
  await expect(
    page.getByRole("heading", { name: `Priya Patel, ${shift.day}` }),
  ).toBeVisible();
  await expectAccessible(page);
  await page.getByText("Change the hours").click();
  const leftAt = new Date(shift.endsAt.getTime() - 45 * 60_000);
  await page.getByLabel("Finished").fill(timeValue(leftAt));
  await page
    .getByLabel("What changed, for the worker")
    .fill("Left 45 minutes early to catch a train.");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Save and approve" }).click();
  await expect(page.getByText("Approved with changes").first()).toBeVisible();
  const { data: toWorker } = await serviceClient()
    .from("dev_outbox")
    .select("body")
    .eq("channel", "email")
    .gte("created_at", since)
    .like("body", "%set your hours%");
  expect(toWorker?.length).toBeGreaterThan(0);

  // The worker queries the change.
  await page.context().clearCookies();
  await signInAsDemo(page, "Priya Patel");
  await page.goto("/worker/timesheets");
  await expect(page.getByText("Changed by the business").first()).toBeVisible();
  await expectAccessible(page);
  await page.goto(`/worker/timesheets/${sheet!.id}`);
  await expect(
    page.getByText(
      `out ${formatTime(new Date(shift.endsAt.getTime() - 3 * 60_000))}`,
    ),
  ).toBeVisible();
  await page
    .getByLabel("What's wrong with these hours?")
    .fill("The supervisor asked me to stay to finish level 4.");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Query these hours" }).click();
  await expect(page.getByText("With our team").first()).toBeVisible();
  const { data: emails } = await serviceClient()
    .from("dev_outbox")
    .select("subject")
    .eq("channel", "email")
    .gte("created_at", since)
    .eq(
      "subject",
      "Priya Patel has queried their hours at Blacktown office tower",
    );
  expect(emails).toHaveLength(1);

  // An admin settles it with the rostered finish.
  await page.context().clearCookies();
  await signInAsDemo(page, "Alex Morgan");
  await page.goto("/admin/queues");
  await expect(
    page.getByRole("heading", { name: /^Timesheet queries/ }),
  ).toBeVisible();
  await expectAccessible(page);
  await page.goto(`/admin/timesheets/${sheet!.id}`);
  await expect(
    page.getByRole("heading", { name: "Settle the query" }),
  ).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel("Finished").fill(timeValue(shift.endsAt));
  await page
    .getByLabel("What was decided, for both sides")
    .fill("Paid to the rostered finish: the supervisor confirmed she stayed.");
  await page.getByRole("button", { name: "Pay these hours" }).click();
  await expect(
    page.getByText("Settled. We've told the worker and the business."),
  ).toBeVisible();
  const settled = await timesheetFor(booking!.assignmentId);
  expect(settled?.status).toBe("approved");
  // To the minute, as typed.
  expect(new Date(settled!.finish_at).getTime()).toBe(
    Math.floor(shift.endsAt.getTime() / 60_000) * 60_000,
  );
  expect(settled?.timesheet_costs?.pay_cents).toBeGreaterThan(0);

  // On our team's daily list, to check both sides heard (Codex's review of
  // the follow-up).
  await page.goto("/admin/hours");
  const listed = page.locator(`[href="/admin/timesheets/${sheet!.id}"]`);
  await expect(
    page.getByRole("row").filter({ has: listed }).getByRole("listitem"),
  ).toHaveText(["Typed in by hand", "Settled by our team"]);

  // Codex focused re-check: had a message not been saved, the page says who
  // to tell (src/server/timesheet-notices.test.ts makes it happen).
  await page.goto("/admin/queues?resolved=1&untold=business");
  await expect(
    page.getByText(
      "Settled, but we couldn't save the message telling the business, so let them know the outcome yourself.",
    ),
  ).toBeVisible();
  await expect(page.getByText(/We've told the worker/)).toBeHidden();
  await expectAccessible(page);
});

test("hours nobody approves in time approve themselves, and the business hears", async ({
  request,
}) => {
  const since = new Date().toISOString();
  const shift = await workedShift([{ name: "Hannah Schmidt" }]);
  const sheet = await timesheetFor(shift.bookings[0]!.assignmentId);
  await serviceClient()
    .from("timesheets")
    .update({ approve_by: new Date(Date.now() - 60_000).toISOString() })
    .eq("id", sheet!.id);

  expect((await request.get("/api/cron/timesheets")).status()).toBe(401);
  const response = await request.get("/api/cron/timesheets", {
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  expect(response.status()).toBe(200);
  const approved = await timesheetFor(shift.bookings[0]!.assignmentId);
  expect(approved?.status).toBe("auto_approved");
  expect(approved?.timesheet_costs?.pay_cents).toBeGreaterThan(0);
  const { data: emails } = await serviceClient()
    .from("dev_outbox")
    .select("subject")
    .eq("channel", "email")
    .gte("created_at", since)
    .eq("subject", "Approved automatically: Hannah Schmidt's hours");
  expect(emails).toHaveLength(1);
});

test("a missed clock-out uses the roster, and the business enters hours for someone who didn't clock in", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const shift = await workedShift([
    { name: "Hannah Schmidt", clockOut: false },
    { name: "Fatima Al-Sayed", clockIn: false },
  ]);
  const response = await request.get("/api/cron/timesheets", {
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  expect(response.status()).toBe(200);
  const fromRoster = await timesheetFor(shift.bookings[0]!.assignmentId);
  expect(fromRoster?.recorded_finish).toBeNull();
  // Timesheets keep whole minutes, the finish rounded up (owner,
  // 16/12/2026), and this roster isn't on the minute: the finish is the
  // end of its minute.
  expect(new Date(fromRoster!.finish_at).getTime()).toBe(
    Math.ceil(shift.endsAt.getTime() / 60_000) * 60_000,
  );
  expect(await timesheetFor(shift.bookings[1]!.assignmentId)).toBeNull();

  await signInAsDemo(page, "Sofia Rossi");
  await page.goto("/business/timesheets");
  // The demo data can have the same people on the same day, so these go
  // by the timesheet and the booking.
  const toApprove = page.locator(`#timesheet-${fromRoster!.id}`);
  await expect(toApprove).toBeVisible();
  await expect(toApprove).toHaveAccessibleName(`Hannah Schmidt, ${shift.day}`);
  await expect(
    page.getByRole("heading", { name: "No hours yet" }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: `Add Fatima Al-Sayed's hours for ${shift.day}` })
    .and(
      page.locator(
        `[href="/business/timesheets/add/${shift.bookings[1]!.assignmentId}"]`,
      ),
    )
    .click();
  await expect(
    page.getByRole("heading", { name: "Add Fatima Al-Sayed's hours" }),
  ).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Approve these hours" }).click();
  await expect(page.getByText("Approved with changes").first()).toBeVisible();
  const entered = await timesheetFor(shift.bookings[1]!.assignmentId);
  expect(entered?.status).toBe("adjusted");
  expect(entered?.recorded_start).toBeNull();

  // Both are on our team's list to check that day (Codex follow-up).
  await page.context().clearCookies();
  await signInAsDemo(page, "Alex Morgan");
  await page.goto("/admin/hours");
  for (const [sheet, name, mark] of [
    [fromRoster!, "Hannah Schmidt", "No clock-out"],
    [entered!, "Fatima Al-Sayed", "Typed in by hand"],
  ] as const) {
    const link = page.locator(`[href="/admin/timesheets/${sheet.id}"]`);
    await expect(link).toHaveAccessibleName(`${name}, ${shift.day}`);
    await expect(
      page.getByRole("row").filter({ has: link }).getByRole("listitem"),
    ).toHaveText([mark]);
  }
  await expectAccessible(page);

  // Hours typed in this week for a shift from longer ago are on it too
  // (Codex's review of the follow-up): the shift and its hours, moved back
  // nine days for a moment.
  const service = serviceClient();
  const moveBack = async (days: number) => {
    const by = (at: string | Date) =>
      new Date(new Date(at).getTime() - days * 86_400_000).toISOString();
    const [shiftMoved, hoursMoved] = await Promise.all([
      service
        .from("shifts")
        .update({ starts_at: by(shift.startsAt), ends_at: by(shift.endsAt) })
        .eq("id", shift.shiftId),
      service
        .from("timesheets")
        .update({
          start_at: by(entered!.start_at),
          finish_at: by(entered!.finish_at),
        })
        .eq("id", entered!.id),
    ]);
    expect(shiftMoved.error ?? hoursMoved.error).toBeNull();
  };
  await moveBack(9);
  try {
    await page.reload();
    const old = page.locator(`[href="/admin/timesheets/${entered!.id}"]`);
    await expect(
      page.getByRole("row").filter({ has: old }).getByRole("listitem"),
    ).toHaveText(["Typed in by hand"]);
  } finally {
    await moveBack(0);
  }
});

/** "07:30" in Sydney, as a time input takes it. */
function timeValue(date: Date) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Australia/Sydney",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}
