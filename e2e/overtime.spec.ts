import { expect, test } from "@playwright/test";

import { fromSydneyTime, sydneyDateKey } from "../src/lib/format";
import {
  bookTestWorker,
  expectAccessible,
  pageLoaded,
  postTestJob,
  releaseTestJob,
  serviceClient,
  signInAsDemo,
} from "./helpers";

// Overtime across a worker's shifts (owner, 02/11/2026): their hours with
// us that day add up, the business whose booking goes past the limit pays
// the overtime, and it's told before it books. And the rest between them
// (owner, 16/12/2026): at least 10 hours from one shift to the next.

const posted: string[] = [];
const raised: string[] = [];
test.afterEach(async () => {
  for (const jobId of posted.splice(0)) await releaseTestJob(jobId);
  await serviceClient()
    .from("admin_flags")
    .update({
      status: "resolved",
      resolution: "Browser test",
      resolved_at: new Date().toISOString(),
    })
    .in("id", raised.splice(0))
    .eq("status", "open");
});

/**
 * A Wednesday (yyyy-mm-dd) 30 to 170 days ahead, clear of other runs. A
 * weekday, as on a Sunday or public holiday the day's own rate is as high
 * as overtime, so other shifts add nothing.
 */
function someWednesday(): string {
  const days = 30 + Math.floor(Math.random() * 141);
  const date = new Date(Date.now() + days * 86_400_000);
  while (date.getUTCDay() !== 3) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

async function setShift(
  shiftId: string,
  day: string,
  from: string,
  to: string,
) {
  const { error } = await serviceClient()
    .from("shifts")
    .update({
      starts_at: fromSydneyTime(day, from).toISOString(),
      ends_at: fromSydneyTime(day, to).toISOString(),
      break_minutes: 0,
    })
    .eq("id", shiftId);
  expect(error).toBeNull();
}

/** Hannah booked 1 am to 7 am (6 hours) at Westside on `day`. */
async function bookedThatMorning(day: string) {
  const job = await postTestJob({
    business: "Westside Cleaning",
    site: "Blacktown office tower",
    category: "Commercial cleaner",
    fillMode: "auto",
  });
  posted.push(job.jobId);
  const { workerId } = await bookTestWorker(job.shiftId, "Hannah Schmidt");
  await setShift(job.shiftId, day, "01:00", "07:00");
  return workerId;
}

/**
 * Another Westside job, 5 pm to 9 pm the same day: 10 hours after the
 * morning, so they've had their rest, and 4 hours, 2.4 past 7.6.
 */
async function afternoonJob(day: string, fillMode: "pick" | "auto") {
  const job = await postTestJob({
    business: "Westside Cleaning",
    site: "Blacktown office tower",
    category: "Commercial cleaner",
    fillMode,
  });
  posted.push(job.jobId);
  await setShift(job.shiftId, day, "17:00", "21:00");
  return job;
}

test("the business sees overtime from a worker's other shifts before it books them, and the worker sees it too", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const day = someWednesday();
  const workerId = await bookedThatMorning(day);
  const job = await afternoonJob(day, "pick");
  const { error } = await serviceClient()
    .from("applications")
    .insert({ shift_id: job.shiftId, worker_id: workerId });
  expect(error).toBeNull();

  await signInAsDemo(page, "Sofia Rossi");
  await page.goto(`/business/jobs/${job.jobId}`);
  const applicants = page.getByRole("region", { name: "Applicants" });
  await expect(
    applicants.getByText(
      /With their other shifts with us that day \(6 h\), 2\.4 h of this shift would be overtime: about \$\d+\.\d\d more, excluding GST\./,
    ),
  ).toBeVisible();
  await expectAccessible(page);

  await applicants
    .getByRole("button", { name: /^Book 1 shift for Hannah/ })
    .click();
  const booked = page.getByRole("region", { name: "Booked" });
  await expect(
    booked.getByText(
      /2\.4 h of this shift is overtime: about \$\d+\.\d\d more, excluding GST\./,
    ),
  ).toBeVisible();

  await page.context().clearCookies();
  await signInAsDemo(page, "Hannah Schmidt");
  await page.goto(`/worker/shifts/${job.jobId}`);
  await expect(
    page.getByText(
      /With your other shifts with us that day \(6 h\), 2\.4 h of this shift is overtime: about \$\d+\.\d\d more for you\./,
    ),
  ).toBeVisible();
  await expectAccessible(page);
});

test("a worker can't take a first-in shift their other shifts would put into overtime, unless the business allowed it", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const day = someWednesday();
  await bookedThatMorning(day);
  const job = await afternoonJob(day, "auto");

  // Finding shifts brings their offers up to date: this one isn't among them.
  await signInAsDemo(page, "Hannah Schmidt");
  await page.goto("/worker/shifts");
  await expect(
    page.getByRole("heading", { name: "Find shifts" }),
  ).toBeVisible();
  await page.goto(`/worker/shifts/${job.jobId}`);
  await expect(
    page.getByRole("heading", { name: "This work isn't available" }),
  ).toBeVisible();

  // The business opens it to workers on overtime.
  const { error } = await serviceClient()
    .from("jobs")
    .update({ allow_overtime: true })
    .eq("id", job.jobId);
  expect(error).toBeNull();
  await page.goto("/worker/shifts");
  await expect(
    page.getByRole("heading", { name: "Find shifts" }),
  ).toBeVisible();
  await page.goto(`/worker/shifts/${job.jobId}`);
  await page.getByRole("button", { name: "Accept this shift" }).click();
  await expect(
    page.getByText(/You're booked on 1 shift/).first(),
  ).toBeVisible();
  await expect(
    page.getByText(
      /2\.4 h of this shift is overtime: about \$\d+\.\d\d more for you\./,
    ),
  ).toBeVisible();
});

/** A Wednesday (yyyy-mm-dd, Sydney) two to three weeks ago, before any recent pay run. */
function aWednesdayAgo(): string {
  const date = new Date(`${sydneyDateKey(new Date())}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 14);
  while (date.getUTCDay() !== 3) date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

test("hours are costed in the order they were booked, so the later booking pays the overtime", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const day = aWednesdayAgo();
  // Booked first: 1 am to 7 am. Booked second: 5 pm to 9 pm, after the 10
  // hours' rest, 2.4 hours of it past 7.6 for the day. Each moves to the day
  // once booked, so the times they were posted at never clash.
  let workerId = "";
  const booked: { shiftId: string; from: string; to: string }[] = [];
  for (const [from, to] of [
    ["01:00", "07:00"],
    ["17:00", "21:00"],
  ] as const) {
    const job = await postTestJob({
      business: "Westside Cleaning",
      site: "Blacktown office tower",
      category: "Commercial cleaner",
      fillMode: "auto",
    });
    posted.push(job.jobId);
    ({ workerId } = await bookTestWorker(job.shiftId, "Hannah Schmidt"));
    await setShift(job.shiftId, day, from, to);
    booked.push({ shiftId: job.shiftId, from, to });
  }

  // Worked as rostered.
  const service = serviceClient();
  const sheets: string[] = [];
  for (const { shiftId, from, to } of booked) {
    const { data: booking } = await service
      .from("assignments")
      .select("id")
      .eq("shift_id", shiftId)
      .eq("worker_id", workerId)
      .single();
    const { error } = await service.from("attendance_events").insert(
      [
        {
          kind: "clock_in",
          occurred_at: fromSydneyTime(day, from).toISOString(),
        },
        {
          kind: "clock_out",
          occurred_at: fromSydneyTime(day, to).toISOString(),
        },
      ].map((event) => ({
        ...event,
        assignment_id: booking!.id,
        inside_geofence: true,
        distance_m: 0,
      })),
    );
    expect(error).toBeNull();
    const { data: sheet } = await service
      .from("timesheets")
      .select("id")
      .eq("assignment_id", booking!.id)
      .single();
    sheets.push(sheet!.id as string);
  }

  // The business approves the afternoon first, then the morning.
  await signInAsDemo(page, "Sofia Rossi");
  for (const id of [...sheets].reverse()) {
    await page.goto(`/business/timesheets/${id}`);
    await page.getByRole("button", { name: "Approve these hours" }).click();
    await expect(page.getByText("Hours approved")).toBeVisible();
  }

  // The afternoon, booked second, has the overtime; the morning has none.
  await page.context().clearCookies();
  await signInAsDemo(page, "Hannah Schmidt");
  // Both are late or early shifts, paid more than ordinary hours.
  await page.goto(`/worker/timesheets/${sheets[1]}`);
  const afternoonPay = page
    .getByRole("list")
    .filter({ hasText: "2 h at $48.09 an hour" });
  await expect(
    afternoonPay.getByText("Overtime", { exact: true }),
  ).toBeVisible();
  await expect(afternoonPay).toContainText("1.6 h at $38.47 an hour");
  await expect(afternoonPay).toContainText("0.4 h at $61.83 an hour");
  // More than 2 hours' overtime earns the cleaners' meal allowance.
  await expect(afternoonPay).toContainText("Meal allowance");
  await page.goto(`/worker/timesheets/${sheets[0]}`);
  await expect(page.getByText("6 h at $38.47 an hour")).toBeVisible();
  await expect(page.getByText("Overtime", { exact: true })).toHaveCount(0);
});

test("a business can't book a worker less than 10 hours from their other shift, and is told why", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const day = someWednesday();
  const workerId = await bookedThatMorning(day);
  // 9 am to 1 pm: two hours after the morning ends.
  const job = await postTestJob({
    business: "Westside Cleaning",
    site: "Blacktown office tower",
    category: "Commercial cleaner",
    fillMode: "pick",
  });
  posted.push(job.jobId);
  await setShift(job.shiftId, day, "09:00", "13:00");
  const { error } = await serviceClient()
    .from("applications")
    .insert({ shift_id: job.shiftId, worker_id: workerId });
  expect(error).toBeNull();

  await signInAsDemo(page, "Sofia Rossi");
  await page.goto(`/business/jobs/${job.jobId}`);
  await page
    .getByRole("region", { name: "Applicants" })
    .getByRole("button", { name: /^Book 1 shift for Hannah/ })
    .click();
  await expect(
    page.getByText(
      "1 shift is too close to a shift they're already booked on: they need 10 hours off between shifts.",
    ),
  ).toBeVisible();
  await expectAccessible(page);
});

/** The day (yyyy-mm-dd) `days` after `day`. */
function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Hannah booked at Westside on each [date, from, to], in order: her
 * bookings. Each shift moves to its day once booked.
 */
async function bookedHannah(
  times: readonly (readonly [string, string, string])[],
): Promise<string[]> {
  const assignments: string[] = [];
  for (const [date, from, to] of times) {
    const job = await postTestJob({
      business: "Westside Cleaning",
      site: "Blacktown office tower",
      category: "Commercial cleaner",
      fillMode: "auto",
    });
    posted.push(job.jobId);
    const { workerId } = await bookTestWorker(job.shiftId, "Hannah Schmidt");
    await setShift(job.shiftId, date, from, to);
    const { data: booking } = await serviceClient()
      .from("assignments")
      .select("id")
      .eq("shift_id", job.shiftId)
      .eq("worker_id", workerId)
      .single();
    assignments.push(booking!.id as string);
  }
  return assignments;
}

/** Clocks the booking in and out on `date` and gives its timesheet. */
async function worked(
  assignmentId: string,
  date: string,
  from: string,
  to: string,
) {
  const service = serviceClient();
  const { error } = await service.from("attendance_events").insert(
    [
      { kind: "clock_in", occurred_at: fromSydneyTime(date, from) },
      { kind: "clock_out", occurred_at: fromSydneyTime(date, to) },
    ].map((event) => ({
      kind: event.kind,
      occurred_at: event.occurred_at.toISOString(),
      assignment_id: assignmentId,
      inside_geofence: true,
      distance_m: 0,
    })),
  );
  expect(error).toBeNull();
  const { data: sheet } = await service
    .from("timesheets")
    .select("id")
    .eq("assignment_id", assignmentId)
    .single();
  return sheet!.id as string;
}

test("hours that leave a worker less than 10 hours off go to our team, and the next shift is paid the short rest rate", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const day = aWednesdayAgo();
  const nextDay = addDays(day, 1);
  // Rostered noon to 8 pm, then 6 am to 10 am the next day: 10 hours off.
  const service = serviceClient();
  const assignments = await bookedHannah([
    [day, "12:00", "20:00"],
    [nextDay, "06:00", "10:00"],
  ]);

  // The first runs late, till 9:30 pm.
  const firstSheet = await worked(assignments[0]!, day, "12:00", "21:30");
  await signInAsDemo(page, "Sofia Rossi");
  await page.goto(`/business/timesheets/${firstSheet}`);
  await page.getByRole("button", { name: "Approve these hours" }).click();
  await expect(page.getByText("Hours approved")).toBeVisible();

  // Our team is asked to pay the next shift at the higher rate.
  const { data: flag } = await service
    .from("admin_flags")
    .select("id")
    .eq("kind", "short_rest")
    .eq("assignment_id", assignments[1]!)
    .single();
  expect(flag).not.toBeNull();
  raised.push(flag!.id as string);
  await page.context().clearCookies();
  await signInAsDemo(page, "Alex Morgan");
  await page.goto(`/admin/queues/${flag!.id}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Short rest between shifts" }),
  ).toBeVisible();
  await expect(
    page.getByText(
      /^8\.5 hours off between Commercial cleaner with Westside Cleaning, \w{3} \d+ \w{3}, 12:00 pm – 9:30 pm and Commercial cleaner with Westside Cleaning, \w{3} \d+ \w{3}, 6:00 am – 10:00 am: less than the 10 hours between shifts\. If they start the later shift before 7:30 am, it's paid at least \$61\.83 an hour, the short rest rate, for the whole shift: Shifta covers the difference, and the business is charged as usual\.$/,
    ),
  ).toBeVisible();
  await expectAccessible(page);

  // The next shift is worked as rostered: the whole of it is paid at least
  // the cleaners' short rest rate, double time (owner, 16/12/2026).
  const nextSheet = await worked(assignments[1]!, nextDay, "06:00", "10:00");
  await page.context().clearCookies();
  await signInAsDemo(page, "Sofia Rossi");
  await page.goto(`/business/timesheets/${nextSheet}`);
  await page.getByRole("button", { name: "Approve these hours" }).click();
  await expect(page.getByText("Hours approved")).toBeVisible();

  await page.context().clearCookies();
  await signInAsDemo(page, "Hannah Schmidt");
  await page.goto(`/worker/timesheets/${nextSheet}`);
  const topUp = page
    .getByRole("listitem")
    .filter({ hasText: "Too little rest between shifts" });
  await expect(topUp).toContainText("4 h topped up to $61.83 an hour");
  await expectAccessible(page);

  // Shifta covers it: the worker's pay has the top-up, the charge doesn't.
  const { data: costed } = await service
    .from("timesheet_costs")
    .select("cost, pay_cents, bill_cents")
    .eq("timesheet_id", nextSheet)
    .single();
  const cost = costed!.cost as {
    lines: { payCents: number; billCents: number }[];
    shortRest?: { minutes: number; payRateCents: number; payCents: number };
    urgentPayCents?: number;
    urgentBillCents?: number;
    allowances?: { payCents: number; billCents: number }[];
  };
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const hoursPay = sum(cost.lines.map((line) => line.payCents));
  expect(cost.shortRest).toEqual({
    minutes: 240,
    payRateCents: 6183,
    payCents: 4 * 6183 - hoursPay,
  });
  expect(costed!.pay_cents).toBe(
    hoursPay +
      cost.shortRest!.payCents +
      (cost.urgentPayCents ?? 0) +
      sum((cost.allowances ?? []).map((item) => item.payCents)),
  );
  expect(costed!.bill_cents).toBe(
    sum(cost.lines.map((line) => line.billCents)) +
      (cost.urgentBillCents ?? 0) +
      sum((cost.allowances ?? []).map((item) => item.billCents)),
  );
});

test("correcting a shift's hours takes the short rest top-up off the next one, even in the next week (Codex targeted re-check)", async ({
  page,
}) => {
  test.setTimeout(180_000);
  // A Sunday and the Monday after, in different pay weeks: rostered noon to
  // 8 pm, then 6 am to 10 am, 10 hours off. Sunday's hours say 9:30 pm.
  const monday = addDays(aWednesdayAgo(), -2);
  const sunday = addDays(monday, -1);
  const service = serviceClient();
  const [sundayBooking, mondayBooking] = await bookedHannah([
    [sunday, "12:00", "20:00"],
    [monday, "06:00", "10:00"],
  ]);
  const sundaySheet = await worked(sundayBooking!, sunday, "12:00", "21:30");
  const mondaySheet = await worked(mondayBooking!, monday, "06:00", "10:00");

  /** The short rest top-up in Monday's pay, or null. */
  const topUp = async () => {
    const { data } = await service
      .from("timesheet_costs")
      .select("cost")
      .eq("timesheet_id", mondaySheet)
      .single();
    return (data!.cost as { shortRest?: object }).shortRest ?? null;
  };
  /** Sunday's hours are queried, and our team settles it. */
  const settle = async (outcome: "8 pm" | "not worked") => {
    await service
      .from("timesheets")
      .update({
        status: "disputed",
        disputed_at: new Date().toISOString(),
        finish_at: fromSydneyTime(sunday, "21:30").toISOString(),
      })
      .eq("id", sundaySheet);
    await page.context().clearCookies();
    await signInAsDemo(page, "Alex Morgan");
    await page.goto(`/admin/timesheets/${sundaySheet}`);
    if (outcome === "8 pm") {
      await page.getByLabel("Finished").fill("20:00");
    } else {
      await page.getByLabel("They didn't work").check();
    }
    await page
      .getByLabel("What was decided, for both sides")
      .fill("Checked with the supervisor.");
    await page
      .getByRole("button", {
        name: outcome === "8 pm" ? "Pay these hours" : "Don't pay them",
      })
      .click();
    await expect(
      page.getByText("Settled. We've told the worker and the business."),
    ).toBeVisible();
  };

  // Once Monday's hours are approved, they're paid the short rest rate.
  await signInAsDemo(page, "Sofia Rossi");
  await page.goto(`/business/timesheets/${mondaySheet}`);
  await page.getByRole("button", { name: "Approve these hours" }).click();
  await expect(page.getByText("Hours approved")).toBeVisible();
  expect(await topUp()).not.toBeNull();

  // Our team finds she finished Sunday at 8 pm: Monday had its rest after
  // all, and its top-up goes straight away, though it's in the next week.
  await settle("8 pm");
  expect(await topUp()).toBeNull();
  await page.context().clearCookies();
  await signInAsDemo(page, "Hannah Schmidt");
  await page.goto(`/worker/timesheets/${mondaySheet}`);
  await pageLoaded(page);
  await expect(page.getByText("Too little rest between shifts")).toHaveCount(0);

  // Had she not worked Sunday at all, the top-up goes too. Monday is costed
  // again with Sunday's 9:30 pm finish first.
  await service
    .from("timesheets")
    .update({ finish_at: fromSydneyTime(sunday, "21:30").toISOString() })
    .eq("id", sundaySheet);
  await service
    .from("timesheet_costs")
    .delete()
    .eq("timesheet_id", mondaySheet);
  const timesheetsJob = async () => {
    const response = await page.request.get("/api/cron/timesheets", {
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
    });
    expect(response.status()).toBe(200);
  };
  await timesheetsJob();
  expect(await topUp()).not.toBeNull();
  const { data: before } = await service
    .from("timesheet_costs")
    .select("*")
    .eq("timesheet_id", mondaySheet)
    .single();
  const settledFrom = new Date().toISOString();
  await settle("not worked");
  expect(await topUp()).toBeNull();

  // Each side is told once.
  const { data: told } = await service
    .from("notifications")
    .select("template")
    .in("template", ["query_settled_worker", "query_settled_business"])
    .like("url", `%/timesheets/${sundaySheet}`)
    .gte("created_at", settledFrom);
  expect(told!.map((row) => row.template).sort()).toEqual([
    "query_settled_business",
    "query_settled_worker",
  ]);

  // Had costing Monday again failed just then, Monday would keep its
  // top-up; the timesheets job costs it again (Codex re-check).
  await service
    .from("timesheet_costs")
    .delete()
    .eq("timesheet_id", mondaySheet);
  const { error } = await service.from("timesheet_costs").insert(before!);
  expect(error).toBeNull();
  expect(await topUp()).not.toBeNull();
  await timesheetsJob();
  expect(await topUp()).toBeNull();
});
