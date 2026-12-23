import { expect, test } from "@playwright/test";

import {
  acceptCurrentAgreement,
  bookTestWorker,
  enterEmailedCode,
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

const LIAM_EMAIL = "liam.obrien@demo.test";

/** Liam takes call-outs and is free now, so the time of day doesn't matter. */
async function liamTakesCallouts() {
  const service = serviceClient();
  const { data: liam } = await service
    .from("profiles")
    .select("id, phone")
    .eq("email", LIAM_EMAIL)
    .single();
  await service
    .from("workers")
    .update({
      urgent_opt_in: true,
      available_now_until: new Date(Date.now() + 4 * 3_600_000).toISOString(),
    })
    .eq("profile_id", liam!.id);
  return { phone: liam!.phone! };
}

test("open work becomes a call-out, and a worker accepts it from the text", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const liam = await liamTakesCallouts();
  const { jobId, shiftId } = await postTestJob({
    business: "Harbour Restoration",
    site: "Granville flood job",
    category: "Restoration technician",
    fillMode: "pick",
  });
  posted.push(jobId);
  // Starting tomorrow, say after a booked worker cancelled.
  await moveShift(shiftId, 40 + Math.random() * 6);

  await signInAsDemo(page, "Lisa Nguyen");
  await page.goto(`/business/jobs/${jobId}`);
  await expect(
    page.getByRole("heading", { name: "Need someone fast?" }),
  ).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Make it a call-out" }).click();
  const dialog = page.getByRole("dialog", { name: "Make this a call-out?" });
  await expect(dialog).toContainText("costs 20% more per hour");
  await dialog.getByRole("button", { name: "Make it a call-out" }).click();
  await expect(
    page
      .getByRole("region", { name: "Call-out" })
      .getByText(
        /^Sent to \d+ workers? by text, and app notification or email\./,
      ),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Need someone fast?" }),
  ).toHaveCount(0);

  // Liam is texted a link, with the call-out rate.
  const { data: texts } = await serviceClient()
    .from("dev_outbox")
    .select("body")
    .eq("channel", "sms")
    .eq("recipient", liam.phone)
    .like("body", `%/worker/shifts/${jobId}`);
  expect(texts).toHaveLength(1);
  expect(texts![0]!.body).toMatch(/with the call-out rate\. First in gets it:/);

  // Signed out, the link asks him to sign in, then brings him back to it.
  await page.context().clearCookies();
  await page.goto(`/worker/shifts/${jobId}`);
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByLabel("Email address").fill(LIAM_EMAIL);
  const sentAfter = new Date();
  await page.getByRole("button", { name: "Email me a code" }).click();
  await enterEmailedCode(page, LIAM_EMAIL, sentAfter);
  await expect(page).toHaveURL(new RegExp(`/worker/shifts/${jobId}$`));
  await page.getByRole("button", { name: "Accept now" }).click();
  await expect(
    page.getByRole("heading", { name: "You're booked on 1 shift" }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "You're booked on 1 shift" }),
  ).toContainText("with the call-out loading");

  // His home screen has the call-out switches.
  await page.goto("/worker");
  const urgent = page.getByRole("region", { name: "Urgent work" });
  await expect(urgent.getByRole("switch", { name: /Call-outs/ })).toBeChecked();
  await expect(
    urgent.getByRole("switch", { name: /Available now/ }),
  ).toBeChecked();
  await expectAccessible(page);
});

test("a worker booked before the work became a call-out isn't promised its loading (Codex re-check)", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { jobId, shiftId } = await postTestJob({
    business: "Harbour Restoration",
    site: "Granville flood job",
    category: "Restoration technician",
    fillMode: "pick",
    headcount: 2,
  });
  posted.push(jobId);
  const hours = 40 + Math.random() * 6;
  await moveShift(shiftId, hours);
  // And another shift on the job, the day before (Codex targeted re-check).
  const start = Date.now() + (hours - 20) * 3_600_000;
  const { data: earlier } = await serviceClient()
    .from("shifts")
    .insert({
      job_id: jobId,
      starts_at: new Date(start).toISOString(),
      ends_at: new Date(start + 2 * 3_600_000).toISOString(),
      headcount: 1,
    })
    .select("id")
    .single();
  // Liam is booked at the ordinary rate, then the business makes the place
  // still open a call-out.
  const { workerId } = await bookTestWorker(shiftId, "Liam O'Brien");
  await signInAsDemo(page, "Lisa Nguyen");
  await page.goto(`/business/jobs/${jobId}`);
  await page.getByRole("button", { name: "Make it a call-out" }).click();
  await page
    .getByRole("dialog", { name: "Make this a call-out?" })
    .getByRole("button", { name: "Make it a call-out" })
    .click();
  await expect(page.getByRole("region", { name: "Call-out" })).toBeVisible();

  // His booking keeps the rate it was made at, so his page doesn't say
  // its pay includes the loading; the other shift, offered to him as a
  // call-out, does.
  await serviceClient()
    .from("shift_matches")
    .upsert(
      {
        shift_id: earlier!.id,
        worker_id: workerId,
        eligible: true,
        visible_from: new Date(Date.now() - 3_600_000).toISOString(),
      },
      { onConflict: "shift_id,worker_id" },
    );
  await page.context().clearCookies();
  await signInAsDemo(page, "Liam O'Brien");
  await page.goto(`/worker/shifts/${jobId}`);
  const booked = page.getByRole("region", {
    name: "You're booked on 1 shift",
  });
  await expect(booked).toContainText("about $");
  await expect(booked).not.toContainText("call-out loading");
  await expect(
    page.getByRole("region", { name: "More shifts you can take" }),
  ).toContainText("with the call-out loading");
  const pay = page.getByRole("region", { name: "Pay" });
  await expect(pay).toContainText("where they apply. They're before tax.");
  await expect(pay).not.toContainText("call-out loading");
});

test("a call-out counts only the workers its offer reached (Audit 04)", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await liamTakesCallouts();
  const service = serviceClient();
  const { data: liam } = await service
    .from("profiles")
    .select("id, phone")
    .eq("email", LIAM_EMAIL)
    .single();
  // Liam can't be reached: no mobile, and an address the demo email
  // service refuses (its test switch).
  await service
    .from("profiles")
    .update({ email: "liam.obrien@nowhere.invalid", phone: null })
    .eq("id", liam!.id);
  try {
    const { jobId, shiftId } = await postTestJob({
      business: "Harbour Restoration",
      site: "Granville flood job",
      category: "Restoration technician",
      fillMode: "auto",
    });
    posted.push(jobId);
    await moveShift(shiftId, 40 + Math.random() * 6);

    await signInAsDemo(page, "Lisa Nguyen");
    await page.goto(`/business/jobs/${jobId}`);
    await page.getByRole("button", { name: "Make it a call-out" }).click();
    await page
      .getByRole("dialog", { name: "Make this a call-out?" })
      .getByRole("button", { name: "Make it a call-out" })
      .click();
    const callout = page.getByRole("region", { name: "Call-out" });
    await expect(callout).toBeVisible();

    // He was offered it, but it couldn't be sent, so he isn't counted.
    const { data: offers } = await service
      .from("notifications")
      .select("profile_id, delivered_at, gave_up_at")
      .eq("template", "urgent_offer")
      .contains("shift_ids", [shiftId]);
    expect(offers).toContainEqual({
      profile_id: liam!.id,
      delivered_at: null,
      gave_up_at: expect.any(String),
    });
    const reached = new Set(
      offers!.filter((offer) => offer.delivered_at).map((o) => o.profile_id),
    ).size;
    await expect(
      callout.getByText(
        reached === 0
          ? /^It hasn't reached anyone yet: no one free and qualified who takes call-outs is nearby, or it's still on its way to them\./
          : new RegExp(`^Sent to ${reached} workers? by`),
      ),
    ).toBeVisible();
  } finally {
    await service
      .from("profiles")
      .update({ email: LIAM_EMAIL, phone: liam!.phone })
      .eq("id", liam!.id);
  }
});

test("a call-out nobody takes in 20 minutes alerts the business and our team", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { jobId, shiftId } = await postTestJob({
    business: "Harbour Restoration",
    site: "Granville flood job",
    category: "Restoration technician",
    fillMode: "auto",
  });
  posted.push(jobId);
  await moveShift(shiftId, 40 + Math.random() * 6);
  // Out for 25 minutes with no one accepting.
  await serviceClient()
    .from("jobs")
    .update({
      type: "urgent",
      callout_started_at: new Date(Date.now() - 25 * 60_000).toISOString(),
      callout_alerted_at: null,
    })
    .eq("id", jobId);

  const response = await request.get("/api/cron/callouts", {
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  expect(response.status()).toBe(200);

  const { data: messages } = await serviceClient()
    .from("dev_outbox")
    .select("body")
    .like("body", "%call-out for%still needs 1 worker%");
  const bodies = (messages ?? []).map((m) => m.body);
  expect(
    bodies.filter((body) => body.includes(`/business/jobs/${jobId}`)),
  ).toHaveLength(1);
  expect(
    bodies.some(
      (body) =>
        body.includes("Harbour Restoration's call-out") &&
        body.includes("/admin/shifts"),
    ),
  ).toBe(true);

  await signInAsDemo(page, "Lisa Nguyen");
  await page.goto(`/business/jobs/${jobId}`);
  await expect(
    page
      .getByRole("region", { name: "Call-out" })
      .getByText(
        "It isn't filled yet, so our team is looking for someone too.",
      ),
  ).toBeVisible();
});

test("a call-out that starts unfilled says workers can't take it now (Codex targeted re-check)", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { jobId, shiftId } = await postTestJob({
    business: "Harbour Restoration",
    site: "Granville flood job",
    category: "Restoration technician",
    fillMode: "auto",
  });
  posted.push(jobId);
  // Made a call-out 3 minutes ago; it started a minute after that.
  await moveShift(shiftId, -2 / 60);
  await serviceClient()
    .from("jobs")
    .update({
      type: "urgent",
      callout_started_at: new Date(Date.now() - 3 * 60_000).toISOString(),
      callout_alerted_at: null,
    })
    .eq("id", jobId);

  const response = await request.get("/api/cron/callouts", {
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  expect(response.status()).toBe(200);

  const { data: messages } = await serviceClient()
    .from("dev_outbox")
    .select("body")
    .like("body", "%call-out for%has started and still needs 1 worker%");
  const bodies = (messages ?? []).map((m) => m.body);
  expect(
    bodies.filter(
      (body) =>
        body.includes(`/business/jobs/${jobId}`) &&
        body.includes("Workers can't accept it once it has started"),
    ),
  ).toHaveLength(1);
  expect(
    bodies.some(
      (body) =>
        body.includes("Harbour Restoration's call-out") &&
        body.includes("/admin/businesses/"),
    ),
  ).toBe(true);

  await signInAsDemo(page, "Lisa Nguyen");
  await page.goto(`/business/jobs/${jobId}`);
  await expect(
    page
      .getByRole("region", { name: "Call-out" })
      .getByText("It's past the start time, and it wasn't filled."),
  ).toBeVisible();
});

test("a call-out offer that couldn't be saved goes out at the next check (Audit 05)", async ({
  request,
}) => {
  test.setTimeout(90_000);
  await liamTakesCallouts();
  const service = serviceClient();
  const { data: liam } = await service
    .from("profiles")
    .select("id")
    .eq("email", LIAM_EMAIL)
    .single();
  const { data: worker } = await service
    .from("workers")
    .select("id")
    .eq("profile_id", liam!.id)
    .single();
  const workerId = worker!.id;
  // Two call-outs whose offers were never saved, as when the database was
  // busy. Liam applied for the first before it became one, so Liam knows
  // about it already.
  const jobs: { jobId: string; shiftId: string }[] = [];
  for (const _ of [1, 2]) {
    const job = await postTestJob({
      business: "Harbour Restoration",
      site: "Granville flood job",
      category: "Restoration technician",
      fillMode: "auto",
    });
    posted.push(job.jobId);
    await moveShift(job.shiftId, 40 + Math.random() * 6);
    await service
      .from("jobs")
      .update({
        type: "urgent",
        callout_started_at: new Date().toISOString(),
        callout_alerted_at: null,
      })
      .eq("id", job.jobId);
    jobs.push(job);
  }
  const [applied, missed] = jobs as [(typeof jobs)[0], (typeof jobs)[0]];
  await service.from("applications").insert({
    shift_id: applied.shiftId,
    worker_id: workerId,
    status: "withdrawn",
  });
  const offersOf = async (shiftId: string) => {
    const { data } = await service
      .from("notifications")
      .select("id")
      .eq("template", "urgent_offer")
      .eq("profile_id", liam!.id)
      .contains("shift_ids", [shiftId]);
    return data ?? [];
  };
  expect(await offersOf(missed.shiftId)).toHaveLength(0);

  // Checked twice, as the job runs every five minutes.
  for (const _ of [1, 2]) {
    const response = await request.get("/api/cron/callouts", {
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
    });
    expect(response.status()).toBe(200);
  }

  // Liam is offered the missed one once, and marked told.
  expect(await offersOf(missed.shiftId)).toHaveLength(1);
  expect(await offersOf(applied.shiftId)).toHaveLength(0);
  const { data: match } = await service
    .from("shift_matches")
    .select("notified_at")
    .eq("shift_id", missed.shiftId)
    .eq("worker_id", workerId)
    .single();
  expect(match?.notified_at).toEqual(expect.any(String));
});

test("a business starts a call-out from its dashboard, from its latest job", async ({
  page,
}) => {
  // Another test publishes new agreement versions, which stops posting.
  await acceptCurrentAgreement("Harbour Restoration");
  await signInAsDemo(page, "Lisa Nguyen");
  await page.goto("/business");
  await page.getByRole("button", { name: "Post a call-out" }).click();
  await expect(page).toHaveURL(/\/business\/post\/[0-9a-f-]+\/when$/);
  // As soon as possible: the start is already filled in.
  await expect(
    page.getByLabel(/Date \(today for as soon as possible\)/),
  ).not.toHaveValue("");
});
