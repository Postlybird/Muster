import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import {
  addDays,
  lastFullWeek,
  paydayOf,
  UNFINISHED_INVOICES,
  type Weekday,
} from "../src/domain/pay-runs";
import { salesPeriodOf } from "../src/domain/sales";
import {
  formatCalendarDate,
  formatCents,
  formatDayShort,
  fromSydneyTime,
  sydneyDateKey,
} from "../src/lib/format";
import { weekLabel } from "../src/lib/pay-run-format";
import {
  bookTestWorker,
  expectAccessible,
  pageLoaded,
  postTestJob,
  releaseTestJob,
  serviceClient,
  signInAsDemo,
  undoPayRuns,
} from "./helpers";

function runWeek() {
  return lastFullWeek(sydneyDateKey(new Date()));
}

const posted: string[] = [];
test.beforeEach(async () => {
  await undoPayRuns(runWeek().start);
});
test.afterEach(async () => {
  for (const jobId of posted.splice(0)) await releaseTestJob(jobId);
  await undoPayRuns(runWeek().start);
});

/**
 * Hours at Westside last week, 10 am to 2 pm and clocked on time:
 * approved, on the Wednesday, unless `day` (days after the Monday),
 * `rostered`, `clocked` or `status` say otherwise.
 */
async function hoursLastWeek(
  name: string,
  {
    day: offset = 2,
    rostered,
    clocked,
    status = "approved",
  }: {
    day?: number;
    rostered?: [Date, Date];
    clocked?: [Date, Date];
    status?: "approved" | "disputed";
  } = {},
) {
  const job = await postTestJob({
    business: "Westside Cleaning",
    site: "Blacktown office tower",
    category: "Commercial cleaner",
    fillMode: "auto",
  });
  posted.push(job.jobId);
  const { workerId } = await bookTestWorker(job.shiftId, name);
  const day = addDays(runWeek().start, offset);
  const [start, end] = (
    rostered ?? [fromSydneyTime(day, "10:00"), fromSydneyTime(day, "14:00")]
  ).map((at) => at.toISOString());
  const [clockIn, clockOut] = clocked?.map((at) => at.toISOString()) ?? [
    start,
    end,
  ];
  const service = serviceClient();
  await service
    .from("shifts")
    .update({ starts_at: start, ends_at: end })
    .eq("id", job.shiftId);
  const { data: booking } = await service
    .from("assignments")
    .select("id")
    .eq("shift_id", job.shiftId)
    .eq("worker_id", workerId)
    .single();
  await service.from("attendance_events").insert([
    {
      assignment_id: booking!.id,
      kind: "clock_in",
      occurred_at: clockIn,
      inside_geofence: true,
    },
    {
      assignment_id: booking!.id,
      kind: "clock_out",
      occurred_at: clockOut,
      inside_geofence: true,
    },
  ]);
  await service
    .from("timesheets")
    .update(
      status === "approved"
        ? { status, approved_at: new Date().toISOString() }
        : { status, disputed_at: new Date().toISOString() },
    )
    .eq("assignment_id", booking!.id);
  return { day, bookingId: booking!.id as string, jobId: job.jobId };
}

/** Runs `check` with today as the pay run day, then puts the setting back. */
async function asRunDay(check: () => Promise<void>) {
  const service = serviceClient();
  const { data: runDay } = await service
    .from("settings")
    .select("value")
    .eq("key", "weekly_run_day")
    .maybeSingle();
  const today = new Intl.DateTimeFormat("en-AU", {
    weekday: "long",
    timeZone: "Australia/Sydney",
  })
    .format(new Date())
    .toLowerCase();
  await service
    .from("settings")
    .upsert({ key: "weekly_run_day", value: today }, { onConflict: "key" });
  try {
    await check();
  } finally {
    await service
      .from("settings")
      .upsert(
        { key: "weekly_run_day", value: runDay?.value ?? "wednesday" },
        { onConflict: "key" },
      );
  }
}

test("an admin runs the week's pay and invoices, and the business sees its invoice", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const week = runWeek();
  const { day, bookingId, jobId } = await hoursLastWeek("Fatima Al-Sayed");
  // Rostered Thursday 11:30 pm, but she started at 12:30 am: her hours are
  // for the Friday (Codex re-check).
  const thursday = addDays(week.start, 3);
  const friday = addDays(week.start, 4);
  await hoursLastWeek("Fatima Al-Sayed", {
    rostered: [
      fromSydneyTime(thursday, "23:30"),
      fromSydneyTime(friday, "03:30"),
    ],
    clocked: [fromSydneyTime(friday, "00:30"), fromSydneyTime(friday, "04:00")],
  });
  const { data: job } = await serviceClient()
    .from("jobs")
    .select("number")
    .eq("id", jobId)
    .single();

  // The business adds its PO number after posting (owner, 04/11/2026).
  await signInAsDemo(page, "Sofia Rossi");
  await page.goto(`/business/jobs/${jobId}`);
  await expect(page.getByText(`Job ${job!.number}`)).toBeVisible();
  await page.getByLabel("PO or reference number").fill("4471-WS");
  await page.getByRole("button", { name: "Save PO number" }).click();
  await expect(page.getByText("PO number saved").first()).toBeVisible();
  await page.context().clearCookies();

  await signInAsDemo(page, "Alex Morgan");
  // From the run day, the dashboard asks us to check the week before it's
  // issued (owner, 14/11/2026).
  const service = serviceClient();
  await asRunDay(async () => {
    await page.goto("/admin");
    const card = page.getByRole("link", { name: /Pay run to check/ });
    await expect(card).toContainText("1");
    await expect(card).toContainText("Needs action");
    await card.click();
    await expect(page).toHaveURL(/\/admin\/pay-runs$/);
  });
  await page.goto("/admin/pay-runs");
  await expect(
    page.getByRole("heading", { name: `Week of ${weekLabel(week)}` }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "Westside Cleaning", exact: true }),
  ).toBeVisible();
  // Each invoice opens to show its lines before anything is issued.
  await page.getByText(/^Westside Cleaning: \d+ lines?,/).click();
  await expect(
    page.getByRole("listitem").filter({ hasText: "Fatima Al-Sayed" }).first(),
  ).toBeVisible();
  await expectAccessible(page);
  // What's issued is what was checked (Codex audit 02): a change since the
  // page loaded, here the business's payment terms, stops the run.
  const { data: westside } = await service
    .from("businesses")
    .select("id, payment_terms_days")
    .eq("trading_name", "Westside Cleaning")
    .single();
  await service
    .from("businesses")
    .update({
      payment_terms_days: westside!.payment_terms_days === 61 ? 62 : 61,
    })
    .eq("id", westside!.id);
  try {
    await page
      .getByRole("button", { name: "Issue invoices and payroll file" })
      .click();
    await page.getByRole("button", { name: "Issue them" }).click();
    await expect(
      page.getByText(/The week's lines have changed since you checked them/),
    ).toBeVisible({ timeout: 30_000 });
  } finally {
    await service
      .from("businesses")
      .update({ payment_terms_days: westside!.payment_terms_days })
      .eq("id", westside!.id);
  }
  await page.reload();
  await page
    .getByRole("button", { name: "Issue invoices and payroll file" })
    .click();
  await page.getByRole("button", { name: "Issue them" }).click();
  await expect(
    page.getByText(/^Done\. Each invoice has been emailed/),
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByRole("row").filter({ hasText: "Fatima Al-Sayed" }).first(),
  ).toBeVisible();
  await expectAccessible(page);

  // Her hours are in the payroll file, as worked.
  const [csv] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: /Payroll file/ }).click(),
  ]);
  expect(csv.suggestedFilename()).toBe(
    `timesheets-${week.start}_${week.end}.csv`,
  );
  const payroll = readFileSync((await csv.path())!, "utf8");
  expect(payroll).toContain(
    `"Al-Sayed, Fatima",${formatCalendarDate(day)},10:00,14:00,0,`,
  );
  expect(payroll).toContain(
    `"Al-Sayed, Fatima",${formatCalendarDate(friday)},00:30,04:00,0,`,
  );
  // The download is in the audit log, with its week (brief §4.9).
  const audit = await page.context().newPage();
  await audit.goto("/admin/audit?table=pay_runs&kind=views");
  await expect(
    audit
      .getByRole("row")
      .filter({ hasText: "Downloaded payroll file: Pay run" })
      .filter({
        hasText: `week: ${formatCalendarDate(week.start)} to ${formatCalendarDate(week.end)}`,
      })
      .first(),
  ).toBeVisible();
  await audit.close();

  // Westside's invoice: its PDF, then the payment arrives.
  const invoice = page
    .getByRole("row")
    .filter({ hasText: "Westside Cleaning" })
    .getByRole("link");
  const number = await invoice.innerText();
  await invoice.click();
  await expect(
    page.getByRole("heading", { name: `Invoice ${number}` }),
  ).toBeVisible();
  const [pdf] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "PDF" }).click(),
  ]);
  expect(
    readFileSync((await pdf.path())!)
      .subarray(0, 5)
      .toString(),
  ).toBe("%PDF-");
  await expectAccessible(page);
  await page.getByLabel("Payment reference (optional)").fill("EFT 4471");
  await page.getByRole("button", { name: "Mark paid" }).click();
  await expect(
    page.getByText(/, reference EFT 4471\. Marked by/),
  ).toBeVisible();

  // The business sees it paid, line by line.
  await page.context().clearCookies();
  await signInAsDemo(page, "Sofia Rossi");
  await page.goto("/business/invoices");
  const row = page.getByRole("listitem").filter({ hasText: number });
  await expect(row.getByText("Paid", { exact: true })).toBeVisible();
  await expectAccessible(page);
  await row.getByRole("link", { name: number, exact: true }).click();
  await expect(
    page
      .getByText(
        "Fatima Al-Sayed · Commercial cleaner · Blacktown office tower",
      )
      .first(),
  ).toBeVisible();
  // A row for each rate, with the job and PO numbers and the award.
  await expect(
    page.getByText(
      `${formatCalendarDate(day)} · Job ${job!.number} · PO 4471-WS`,
    ),
  ).toBeVisible();
  await expect(
    page.getByText("Cleaning Services Award 2020, level 1").first(),
  ).toBeVisible();
  await expect(
    page.getByText("10:00 am to 2:00 pm", { exact: true }),
  ).toBeVisible();
  const charges = page.getByRole("list", {
    name: `Charges for ${formatCalendarDate(day)}`,
  });
  await expect(charges.getByRole("listitem")).toHaveCount(1);
  await expect(charges).toContainText(
    /^Ordinary: 4 h at \$\d+\.\d\d\/h\$\d+\.\d\d$/,
  );
  await expect(
    page.getByRole("list", {
      name: `Charges for ${formatCalendarDate(friday)}`,
    }),
  ).toBeVisible();
  await expectAccessible(page);
  const [copy] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Download PDF" }).click(),
  ]);
  expect(copy.suggestedFilename()).toBe(`${number}.pdf`);

  // Paid hours can't be changed now.
  const { error } = await service
    .from("timesheets")
    .update({ break_minutes: 30 })
    .eq("assignment_id", bookingId);
  expect(error?.message).toBe(
    "These hours have been paid. Contact us if something's wrong",
  );
});

test("on the run day, our team hears about pay that can't go yet, and the page says why", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const week = runWeek();
  const service = serviceClient();
  // Hannah's Monday hours are queried, so her approved Wednesday hours
  // wait for them: they decide what's overtime (owner, 15/12/2026).
  const monday = await hoursLastWeek("Hannah Schmidt", {
    day: 0,
    status: "disputed",
  });
  const wednesday = await hoursLastWeek("Hannah Schmidt");
  const { data: held } = await service
    .from("timesheets")
    .select("id, start_at")
    .eq("assignment_id", wednesday.bookingId)
    .single();
  const told = `pay_held:${week.start}:%`;
  await service.from("notifications").delete().like("dedupe_key", told);
  try {
    await asRunDay(async () => {
      const response = await request.get("/api/cron/pay-run", {
        headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
      });
      expect(response.status()).toBe(200);
    });
    const { data: messages } = await service
      .from("notifications")
      .select("body")
      .eq("template", "admin_pay_held")
      .like("dedupe_key", told);
    expect(messages!.length).toBeGreaterThan(0);
    expect(messages![0]!.body).toMatch(
      new RegExp(
        `^\\d+ timesheets? from the week of ${weekLabel(week)} or before can't be paid yet`,
      ),
    );

    await signInAsDemo(page, "Alex Morgan");
    await page.goto("/admin/pay-runs");
    await expect(
      page.getByText(
        /approved timesheets? waits? for the hours of another of the same worker.s shifts: one booked earlier that week/,
      ),
    ).toBeVisible();
    // Each is listed, with a link to its hours (Codex targeted re-check).
    await expect(
      page.locator(`a[href="/admin/timesheets/${held!.id}"]`),
    ).toHaveText(`Hannah Schmidt, ${formatDayShort(held!.start_at)}`);
    await expect(
      page.getByText(/queried timesheets? (is|are) waiting/),
    ).toBeVisible();
  } finally {
    // Settled, so later runs aren't held up by them.
    await service
      .from("timesheets")
      .update({ status: "rejected" })
      .eq("assignment_id", monday.bookingId);
  }
});

test("hours that become payable after the week is run are paid in a catch-up, straight away (Audit 05)", async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  const week = runWeek();
  const service = serviceClient();
  const runDayJob = async () => {
    await asRunDay(async () => {
      const response = await request.get("/api/cron/pay-run", {
        headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
      });
      expect(response.status()).toBe(200);
    });
  };
  const toldOf = async (template: string, key: string) => {
    const { data } = await service
      .from("notifications")
      .select("id")
      .eq("template", template)
      .like("dedupe_key", `${key}:%`);
    return data!.length;
  };
  // Hannah's Monday hours are queried, so Hannah's approved Wednesday
  // hours wait for them (owner, 15/12/2026). Fatima's can go.
  const monday = await hoursLastWeek("Hannah Schmidt", {
    day: 0,
    status: "disputed",
  });
  await hoursLastWeek("Hannah Schmidt");
  await hoursLastWeek("Fatima Al-Sayed");
  const held = `pay_held:${week.start}`;
  const catchUp = `pay_catch_up:${week.start}`;
  await service.from("notifications").delete().like("dedupe_key", `${held}:%`);
  await service
    .from("notifications")
    .delete()
    .like("dedupe_key", `${catchUp}:%`);
  try {
    // The week is run early, before the run day.
    await signInAsDemo(page, "Alex Morgan");
    await page.goto("/admin/pay-runs");
    await page
      .getByRole("button", { name: "Issue invoices and payroll file" })
      .click();
    await page.getByRole("button", { name: "Issue them" }).click();
    await expect(
      page.getByText(/^Done\. Each invoice has been emailed/),
    ).toBeVisible({ timeout: 30_000 });

    // Once it's run, the page still says what couldn't be paid, and the
    // run day's email about it still goes.
    await page.goto("/admin/pay-runs");
    await expect(page.getByText("This week has been run.")).toBeVisible();
    await expect(
      page.getByText(
        /approved timesheets? waits? for the hours of another of the same worker.s shifts: one booked earlier that week/,
      ),
    ).toBeVisible();
    await runDayJob();
    expect(await toldOf("admin_pay_held", held)).toBeGreaterThan(0);
    expect(await toldOf("admin_pay_catch_up", catchUp)).toBe(0);

    // Our team settles the query: the Monday hours stand, so both shifts
    // can be paid, and the dashboard asks for a catch-up.
    await service
      .from("timesheets")
      .update({ status: "approved", approved_at: new Date().toISOString() })
      .eq("assignment_id", monday.bookingId);
    await page.goto("/admin");
    const card = page.getByRole("link", { name: /Catch-up pay to issue/ });
    await expect(card.getByText("2", { exact: true })).toBeVisible();
    await expect(card).toContainText("Needs action");
    await runDayJob();
    expect(await toldOf("admin_pay_catch_up", catchUp)).toBeGreaterThan(0);
    await card.click();
    await expect(page).toHaveURL(/\/admin\/pay-runs$/);

    // Paid by the week's run day, or straight away once it's passed.
    const { data: runDay } = await service
      .from("settings")
      .select("value")
      .eq("key", "weekly_run_day")
      .single();
    const day = runDay!.value as Weekday;
    const payday = paydayOf(week, day);
    const due = `${day[0]!.toUpperCase()}${day.slice(1)} ${formatCalendarDate(payday)}`;
    await expect(page.getByRole("heading", { name: "Catch-up" })).toBeVisible();
    await expect(
      page.getByText(
        payday < sydneyDateKey(new Date())
          ? `Their pay was due on ${due}, the week's run day: issue them and pay them straight away.`
          : `Pay them by ${due}, the week's run day.`,
      ),
    ).toBeVisible();
    await page.getByText(/^Westside Cleaning: 2 lines,/).click();
    await expect(
      page.getByRole("listitem").filter({ hasText: "Hannah Schmidt" }),
    ).toHaveCount(2);
    await expectAccessible(page);
    await page
      .getByRole("button", { name: "Issue catch-up invoices and payroll file" })
      .click();
    await page.getByRole("button", { name: "Issue them" }).click();
    await expect(
      page.getByRole("heading", {
        name: `Catch-up for the week of ${weekLabel(week)}`,
      }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(
      page.getByText(
        /^Done\. Each invoice has been emailed.* Download its payroll file, and pay it as an extra pay/,
      ),
    ).toBeVisible();
    await expectAccessible(page);

    // Its own payroll file: Hannah's two shifts, and not Fatima's, which
    // the week's run paid.
    const [csv] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: /Payroll file/ }).click(),
    ]);
    expect(csv.suggestedFilename()).toMatch(
      new RegExp(
        `^timesheets-${week.start}_${week.end}_catch-up-\\d{4}-\\d{2}-\\d{2}-\\d{4}\\.csv$`,
      ),
    );
    const payroll = readFileSync((await csv.path())!, "utf8");
    for (const date of [week.start, addDays(week.start, 2)]) {
      expect(payroll).toContain(
        `"Schmidt, Hannah",${formatCalendarDate(date)},10:00,14:00,0,`,
      );
    }
    expect(payroll).not.toContain("Al-Sayed");

    // Both runs are listed, and nothing's left to pay.
    await page.goto("/admin/pay-runs");
    await expect(
      page.getByRole("link", { name: `${weekLabel(week)}, catch-up` }),
    ).toBeVisible();
    await pageLoaded(page);
    await expect(page.getByRole("heading", { name: "Catch-up" })).toHaveCount(
      0,
    );
  } finally {
    // Settled, so later runs aren't held up by them.
    await service
      .from("timesheets")
      .update({ status: "rejected" })
      .eq("assignment_id", monday.bookingId)
      .eq("status", "disputed");
  }
});

test("hours corrected into a week that's been paid show our team what the worker is still owed, and the run stays as it was (Codex focused re-check)", async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  const week = runWeek();
  const monday = addDays(week.start, 7);
  test.skip(
    Date.now() < fromSydneyTime(monday, "07:00").getTime(),
    "This Monday's early shift hasn't finished yet.",
  );
  const service = serviceClient();
  // Overtime after 6 hours a week, so one 4-hour shift shows it.
  const { data: weekly } = await service
    .from("settings")
    .select("value")
    .eq("key", "weekly_overtime_after_hours")
    .maybeSingle();
  await service
    .from("settings")
    .upsert(
      { key: "weekly_overtime_after_hours", value: 6 },
      { onConflict: "key" },
    );
  const raised: string[] = [];
  try {
    // Booked first: 1 am to 7 am on the Monday after the week. Booked
    // second: 10 am to 2 pm in the week, under the 6 hours. Both approved.
    const early = await hoursLastWeek("Hannah Schmidt", {
      day: 7,
      rostered: [
        fromSydneyTime(monday, "01:00"),
        fromSydneyTime(monday, "07:00"),
      ],
    });
    const later = await hoursLastWeek("Hannah Schmidt");

    // The week is run, paying the 10 am shift as ordinary hours.
    await signInAsDemo(page, "Alex Morgan");
    await page.goto("/admin/pay-runs");
    await page
      .getByRole("button", { name: "Issue invoices and payroll file" })
      .click();
    await page.getByRole("button", { name: "Issue them" }).click();
    await expect(
      page.getByText(/^Done\. Each invoice has been emailed/),
    ).toBeVisible({ timeout: 30_000 });
    const paidLine = async () => {
      const { data } = await service
        .from("pay_run_lines")
        .select("pay_cents, timesheets(timesheet_costs(pay_cents))")
        .eq("assignment_id", later.bookingId)
        .single();
      return {
        paid: data!.pay_cents,
        costed: one(one(data!.timesheets)?.timesheet_costs)?.pay_cents,
      };
    };
    const asPaid = await paidLine();
    expect(asPaid.costed).toBe(asPaid.paid);

    // Monday's hours are queried: she started at 11:30 pm on the Sunday,
    // in the week that's been paid, and they count before the 10 am
    // shift's, which should have been overtime. Our team settles it.
    const earlySheet = await sheetOf(early.bookingId);
    await service
      .from("timesheets")
      .update({ status: "disputed", disputed_at: new Date().toISOString() })
      .eq("id", earlySheet.id);
    await page.goto(`/admin/timesheets/${earlySheet.id}`);
    await page.getByLabel("Started").fill("23:30");
    await page
      .getByLabel("What was decided, for both sides")
      .fill("She started early, as the supervisor asked.");
    await page.getByRole("button", { name: "Pay these hours" }).click();
    await expect(
      page.getByText("Settled. We've told the worker and the business."),
    ).toBeVisible();

    // The run stays as it was, and our team is told what she's still owed.
    expect(await paidLine()).toEqual(asPaid);
    const owed = async () => {
      const { data } = await service
        .from("admin_flags")
        .select("id, status, summary")
        .eq("kind", "underpaid")
        .eq("assignment_id", later.bookingId);
      raised.push(...data!.map((flag) => flag.id));
      return data!;
    };
    const [flag, ...others] = await owed();
    expect(others).toHaveLength(0);
    expect(flag!.status).toBe("open");
    const amount = /paid the worker (\$[\d,]+\.\d\d) more/.exec(
      flag!.summary,
    )?.[1];
    expect(amount).toBeTruthy();
    const { data: emails } = await service
      .from("notifications")
      .select("id")
      .eq("template", "admin_underpaid")
      .like("dedupe_key", `admin_underpaid:${flag!.id}:%`);
    expect(emails!.length).toBeGreaterThan(0);
    await page.goto(`/admin/queues/${flag!.id}`);
    await expect(page.getByText("Paid hours owed more").first()).toBeVisible();
    await expect(page.getByText(flag!.summary)).toBeVisible();
    await expectAccessible(page);

    // Costing again raises nothing more.
    const timesheetsJob = async () => {
      const response = await request.get("/api/cron/timesheets", {
        headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
      });
      expect(response.status()).toBe(200);
    };
    await service
      .from("timesheet_costs")
      .delete()
      .eq("timesheet_id", earlySheet.id);
    await timesheetsJob();
    expect(await owed()).toEqual([flag]);

    // The payroll file checks itself: with the paid shift's costing gone
    // (it can't change once paid), there's no file.
    const laterSheet = await sheetOf(later.bookingId);
    await service
      .from("timesheet_costs")
      .delete()
      .eq("timesheet_id", laterSheet.id);
    const { data: line } = await service
      .from("pay_run_lines")
      .select("pay_run_id")
      .eq("assignment_id", later.bookingId)
      .single();
    const file = await page.request.get(
      `/admin/pay-runs/${line!.pay_run_id}/payroll`,
    );
    expect(file.status()).toBe(409);
    expect(await file.text()).toContain(
      "Some hours were costed again after this run was issued, so the file wasn't made",
    );

    // It's what the shift pays now, worked out once it's no longer paid.
    await undoPayRuns(week.start);
    await timesheetsJob();
    const now = one(
      (await sheetOf(later.bookingId)).timesheet_costs,
    )?.pay_cents;
    expect(formatCents(now! - asPaid.paid)).toBe(amount);
  } finally {
    await service
      .from("admin_flags")
      .update({
        status: "resolved",
        resolution: "Browser test",
        resolved_at: new Date().toISOString(),
      })
      .in("id", raised)
      .eq("status", "open");
    await service
      .from("settings")
      .upsert(
        { key: "weekly_overtime_after_hours", value: weekly?.value ?? 38 },
        { onConflict: "key" },
      );
  }
});

/** A row from a one-to-one link, however the client types it. */
function one<T>(value: T | T[] | null | undefined): T | null {
  return (Array.isArray(value) ? value[0] : value) ?? null;
}

/** A booking's timesheet, with its costing. */
async function sheetOf(bookingId: string) {
  const { data } = await serviceClient()
    .from("timesheets")
    .select("id, timesheet_costs(pay_cents)")
    .eq("assignment_id", bookingId)
    .single();
  return data!;
}

test("site supervisors don't see invoices", async ({ page }) => {
  await signInAsDemo(page, "Tom Walsh");
  await page.goto("/business/invoices");
  await expect(
    page.getByText("Your owner or managers look after invoices."),
  ).toBeVisible();
});

test("an invoice that couldn't be emailed is never called done, and goes the next morning (Audit 05)", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  await hoursLastWeek("Fatima Al-Sayed");
  const service = serviceClient();
  const { data: westside } = await service
    .from("businesses")
    .select("id, accounts_email")
    .eq("trading_name", "Westside Cleaning")
    .single();
  // The email service turns Westside's address away when the week is run.
  await service
    .from("businesses")
    .update({ accounts_email: "accounts@westside.invalid" })
    .eq("id", westside!.id);
  let number: string;
  try {
    await signInAsDemo(page, "Alex Morgan");
    await page.goto("/admin/pay-runs");
    await page
      .getByRole("button", { name: "Issue invoices and payroll file" })
      .click();
    await page.getByRole("button", { name: "Issue them" }).click();
    await expect(page.getByText(/^The week is saved\./)).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText(/^Done\./)).toHaveCount(0);
    await expect(
      page.getByText(
        "1 invoice hasn't been made or emailed yet. We try again each morning, or you can now.",
      ),
    ).toBeVisible();
    const run = new URL(page.url()).pathname;
    number = await page
      .getByRole("row")
      .filter({ hasText: "Westside Cleaning" })
      .getByRole("link")
      .innerText();

    // The dashboard counts it, and opens the run.
    const { count } = await service
      .from("invoices")
      .select("id", { count: "exact", head: true })
      .or(UNFINISHED_INVOICES);
    await page.goto("/admin");
    const card = page.getByRole("link", {
      name: /Invoices not made or emailed/,
    });
    await expect(card).toContainText(String(count));
    await card.click();
    await expect(page).toHaveURL(run);

    // Our team credits some of it before it's gone.
    const { data: invoice } = await service
      .from("invoices")
      .select("id")
      .eq("number", number)
      .single();
    await page.goto(`/admin/invoices/${invoice!.id}`);
    await page.getByLabel("Amount to credit, including GST").fill("11.00");
    await page.getByLabel("Reason").fill("Charged for a break that was taken.");
    await page.getByRole("button", { name: "Issue credit note" }).click();
    await expect(
      page.getByText(
        /^Credit note CN-\d+ for \$11\.00 issued\. It couldn't be emailed just now/,
      ),
    ).toBeVisible();
    await page.goto(run);
  } finally {
    await service
      .from("businesses")
      .update({ accounts_email: westside!.accounts_email })
      .eq("id", westside!.id);
  }

  // With the address put right, the morning job sends it.
  const since = new Date().toISOString();
  const response = await request.get("/api/cron/invoice-reminders", {
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  expect(response.status()).toBe(200);
  const { data: emails } = await service
    .from("dev_outbox")
    .select("body, meta")
    .eq("channel", "email")
    .eq("recipient", westside!.accounts_email!)
    .eq("subject", `Tax invoice ${number} from Shifta`)
    .gte("created_at", since);
  expect(emails).toHaveLength(1);
  expect(emails![0]!.meta).toMatchObject({ attachments: [`${number}.pdf`] });
  // It asks for what's left after the credit (Codex review).
  const { data: sent } = await service
    .from("invoices")
    .select("total_cents, gst_cents, credit_notes(gst_cents)")
    .eq("number", number)
    .single();
  const creditedGst = sent!.credit_notes.reduce(
    (sum, note) => sum + note.gst_cents,
    0,
  );
  expect(emails![0]!.body).toContain(
    `Amount due: ${formatCents(sent!.total_cents - 1_100)} (including GST of ${formatCents(sent!.gst_cents - creditedGst)}),`,
  );
  await page.reload();
  await expect(page.getByRole("row").filter({ hasText: number })).toContainText(
    westside!.accounts_email!,
  );
  await expect(page.getByText(/made or emailed yet/)).toHaveCount(0);
  await expectAccessible(page);
});

test("a business with an overdue invoice is reminded, once a day, with the invoice attached", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  await hoursLastWeek("Fatima Al-Sayed");
  await signInAsDemo(page, "Alex Morgan");
  await page.goto("/admin/pay-runs");
  await page
    .getByRole("button", { name: "Issue invoices and payroll file" })
    .click();
  await page.getByRole("button", { name: "Issue them" }).click();
  await expect(
    page.getByText(/^Done\. Each invoice has been emailed/),
  ).toBeVisible({ timeout: 30_000 });
  const invoice = page
    .getByRole("row")
    .filter({ hasText: "Westside Cleaning" })
    .getByRole("link");
  const number = await invoice.innerText();

  // It fell due yesterday.
  const service = serviceClient();
  const today = sydneyDateKey(new Date());
  const { error } = await service
    .from("invoices")
    .update({ due_on: addDays(today, -1) })
    .eq("number", number);
  expect(error).toBeNull();
  const { data: westside } = await service
    .from("businesses")
    .select("accounts_email")
    .eq("trading_name", "Westside Cleaning")
    .single();
  const since = new Date().toISOString();
  const runReminders = async () => {
    const response = await request.get("/api/cron/invoice-reminders", {
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
    });
    expect(response.status()).toBe(200);
  };
  await runReminders();
  await runReminders();

  const { data: emails } = await service
    .from("dev_outbox")
    .select("subject, body, meta")
    .eq("channel", "email")
    .eq("recipient", westside!.accounts_email)
    .eq("subject", `Reminder: invoice ${number} is overdue`)
    .gte("created_at", since);
  expect(emails).toHaveLength(1);
  expect(emails![0]!.body).toContain(`Reference: ${number}`);
  expect(emails![0]!.meta).toMatchObject({ attachments: [`${number}.pdf`] });

  await invoice.click();
  await expect(
    page.getByText(`1 sent, the last on ${formatCalendarDate(today)}`),
  ).toBeVisible();
  await expectAccessible(page);
});

test("an admin credits an invoice, and the business gets the credit note", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await hoursLastWeek("Fatima Al-Sayed");
  await signInAsDemo(page, "Alex Morgan");
  await page.goto("/admin/pay-runs");
  await page
    .getByRole("button", { name: "Issue invoices and payroll file" })
    .click();
  await page.getByRole("button", { name: "Issue them" }).click();
  await expect(
    page.getByText(/^Done\. Each invoice has been emailed/),
  ).toBeVisible({ timeout: 30_000 });
  const invoice = page
    .getByRole("row")
    .filter({ hasText: "Westside Cleaning" })
    .getByRole("link");
  const number = await invoice.innerText();
  await invoice.click();
  await expect(
    page.getByRole("heading", { name: `Invoice ${number}` }),
  ).toBeVisible();

  const service = serviceClient();
  const { data: before } = await service
    .from("invoices")
    .select("id, total_cents, gst_cents, business_id")
    .eq("number", number)
    .single();
  const { data: westside } = await service
    .from("businesses")
    .select("accounts_email")
    .eq("id", before!.business_id)
    .single();
  const since = new Date().toISOString();

  // More than the invoice is refused; then $11.00 of it is credited.
  const amount = page.getByLabel("Amount to credit, including GST");
  await amount.fill(((before!.total_cents + 100) / 100).toFixed(2));
  await page.getByLabel("Reason").fill("Charged for a break that was taken.");
  await page.getByRole("button", { name: "Issue credit note" }).click();
  await expect(
    page.getByText("That's more than is left to credit on the invoice").first(),
  ).toBeVisible();
  await amount.fill("11.00");
  await page.getByRole("button", { name: "Issue credit note" }).click();
  const issued = page.getByText(
    /^Credit note CN-\d+ for \$11\.00 issued and emailed to the business\.$/,
  );
  await expect(issued).toBeVisible();
  const note = (await issued.innerText()).split(" ")[2]!;
  await expect(page.getByText(`${note}: $11.00`)).toBeVisible();
  await expect(
    page.getByText("Charged for a break that was taken."),
  ).toBeVisible();
  await expectAccessible(page);

  // Issuing it again by mistake doesn't credit it twice (Codex review).
  await amount.fill("11.00");
  await page.getByLabel("Reason").fill("Charged for a break that was taken.");
  await page.getByRole("button", { name: "Issue credit note" }).click();
  await expect(
    page.getByText("That credit note has just been issued."),
  ).toBeVisible();
  const { count: issuedNotes } = await service
    .from("credit_notes")
    .select("id", { count: "exact", head: true })
    .eq("invoice_id", before!.id);
  expect(issuedNotes).toBe(1);

  const [pdf] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: `Download ${note} (PDF)` }).click(),
  ]);
  expect(pdf.suggestedFilename()).toBe(`${note}.pdf`);
  expect(
    readFileSync((await pdf.path())!)
      .subarray(0, 5)
      .toString(),
  ).toBe("%PDF-");

  const { data: emails } = await service
    .from("dev_outbox")
    .select("subject, body, meta")
    .eq("channel", "email")
    .eq("recipient", westside!.accounts_email!)
    .eq("subject", `Credit note ${note} from Shifta`)
    .gte("created_at", since);
  expect(emails).toHaveLength(1);
  expect(emails![0]!.body).toContain(
    `We've credited $11.00 (including GST of $1.00) against invoice ${number}.`,
  );
  expect(emails![0]!.meta).toMatchObject({ attachments: [`${note}.pdf`] });

  // The business sees the credit note and what's left to pay.
  const left = before!.total_cents - 1_100;
  await page.context().clearCookies();
  await signInAsDemo(page, "Sofia Rossi");
  await page.goto(`/business/invoices/${before!.id}`);
  await expect(
    page.getByText(`${formatCents(left)} due by`, { exact: false }),
  ).toContainText("after $11.00 credited.");
  await expect(page.getByText(`${note}: $11.00 credited`)).toBeVisible();
  await expectAccessible(page);
  const [copy] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: `Download ${note} (PDF)` }).click(),
  ]);
  expect(copy.suggestedFilename()).toBe(`${note}.pdf`);

  // Crediting the rest closes it, and the notes' GST adds up to the invoice's.
  await page.context().clearCookies();
  await signInAsDemo(page, "Alex Morgan");
  await page.goto(`/admin/invoices/${before!.id}`);
  await page
    .getByLabel("Amount to credit, including GST")
    .fill((left / 100).toFixed(2));
  await page.getByLabel("Reason").fill("The shift was cancelled by us.");
  await page.getByRole("button", { name: "Issue credit note" }).click();
  await expect(page.getByText("There's nothing left to credit.")).toBeVisible();
  await expect(
    page.getByText(`${formatCents(before!.total_cents)} credited.`),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark paid" })).toHaveCount(0);
  await expectAccessible(page);
  const { data: notes } = await service
    .from("credit_notes")
    .select("gst_cents, total_cents")
    .eq("invoice_id", before!.id);
  expect(notes!.reduce((sum, n) => sum + n.total_cents, 0)).toBe(
    before!.total_cents,
  );
  expect(notes!.reduce((sum, n) => sum + n.gst_cents, 0)).toBe(
    before!.gst_cents,
  );
});

test("the sales and GST report adds up invoices, credit notes and payments", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await hoursLastWeek("Fatima Al-Sayed");
  await signInAsDemo(page, "Alex Morgan");
  await page.goto("/admin/pay-runs");
  await page
    .getByRole("button", { name: "Issue invoices and payroll file" })
    .click();
  await page.getByRole("button", { name: "Issue them" }).click();
  await expect(
    page.getByText(/^Done\. Each invoice has been emailed/),
  ).toBeVisible({ timeout: 30_000 });
  const invoice = page
    .getByRole("row")
    .filter({ hasText: "Westside Cleaning" })
    .getByRole("link");
  const number = await invoice.innerText();
  await invoice.click();

  // $11.00 is credited, then the rest is paid.
  await page.getByLabel("Amount to credit, including GST").fill("11.00");
  await page.getByLabel("Reason").fill("Charged for a break that was taken.");
  await page.getByRole("button", { name: "Issue credit note" }).click();
  const issued = page.getByText(/^Credit note CN-\d+ for \$11\.00 issued/);
  await expect(issued).toBeVisible();
  const note = (await issued.innerText()).split(" ")[2]!;
  await page.getByLabel("Payment reference (optional)").fill("EFT 5150");
  await page.getByRole("button", { name: "Mark paid" }).click();
  await expect(
    page.getByText(/, reference EFT 5150\. Marked by/),
  ).toBeVisible();
  const { data: billed } = await serviceClient()
    .from("invoices")
    .select("subtotal_cents, gst_cents, total_cents")
    .eq("number", number)
    .single();

  // This month: the invoice, less the credit note, and the payment.
  await page.goto("/admin/sales");
  await expect(
    page.getByRole("heading", { name: "Sales and GST" }),
  ).toBeVisible();
  const issuedLines = page.getByRole("region", {
    name: "Invoices and credit notes issued",
  });
  await expect(
    issuedLines.getByRole("row").filter({
      has: page.getByRole("link", { name: number, exact: true }),
    }),
  ).toContainText(formatCents(billed!.total_cents));
  await expect(
    issuedLines.getByRole("row").filter({
      has: page.getByRole("link", { name: note, exact: true }),
    }),
  ).toContainText("-$11.00");
  // The run invoiced other businesses too.
  const today = sydneyDateKey(new Date());
  const month = salesPeriodOf("this_month", today);
  const { data: invoiced } = await serviceClient()
    .from("invoices")
    .select("gst_cents")
    .gte("issued_on", month.from)
    .lte("issued_on", month.to);
  const invoicedGst = invoiced!.reduce((sum, i) => sum + i.gst_cents, 0);
  await expect(
    page.getByText(`${formatCents(invoicedGst)} invoiced, less $1.00 credited`),
  ).toBeVisible();
  await expect(
    page.getByText(formatCents(invoicedGst - 100), { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Payments received" }).getByRole("row", {
      name: new RegExp(number),
    }),
  ).toContainText(formatCents(billed!.total_cents - 1_100));
  await expectAccessible(page);

  const [csv] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Spreadsheet (CSV)" }).click(),
  ]);
  expect(csv.suggestedFilename()).toBe(`sales-${month.from}_${month.to}.csv`);
  const rows = readFileSync((await csv.path())!, "utf8").split("\r\n");
  const date = formatCalendarDate(today);
  const money = (cents: number) => (cents / 100).toFixed(2);
  expect(rows).toContainEqual(
    expect.stringMatching(
      new RegExp(
        `^Invoice,${date},${number},${number},.*,${money(billed!.subtotal_cents)},${money(billed!.gst_cents)},${money(billed!.total_cents)},Paid$`,
      ),
    ),
  );
  expect(rows).toContainEqual(
    expect.stringMatching(
      new RegExp(
        `^Credit note,${date},${note},${number},.*,-10\\.00,-1\\.00,-11\\.00,Charged for a break that was taken\\.$`,
      ),
    ),
  );
  expect(rows).toContainEqual(
    expect.stringMatching(
      new RegExp(
        `^Payment,${date},${number},${number},.*,${money(billed!.total_cents - 1_100)},Reference EFT 5150$`,
      ),
    ),
  );
});
