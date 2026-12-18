import { expect, test } from "@playwright/test";

import { rankScore } from "../src/domain/eligibility";
import { PAYABLE_STATUSES } from "../src/domain/timesheets";
import {
  expectAccessible,
  pageAs,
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

test("a worker applies, the business picks them, and they see the address", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { jobId } = await postTestJob({
    business: "Harbour Restoration",
    site: "Granville flood job",
    category: "Restoration technician",
    fillMode: "pick",
  });
  posted.push(jobId);

  // Liam applies, changes his mind, then applies again.
  await signInAsDemo(page, "Liam O'Brien");
  await page.goto(`/worker/shifts/${jobId}`);
  await expect(
    page.getByRole("heading", { name: "Apply for this work" }),
  ).toBeVisible();
  await expect(page.getByText(/Parramatta Rd/)).toHaveCount(0);
  await expectAccessible(page);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Applied for 1 shift" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Withdraw application" }).click();
  await expect(
    page.getByRole("heading", { name: "Apply for this work" }),
  ).toBeVisible();
  // This time with a note, which can't carry his number.
  const pitch = "Four years on water damage jobs, and my own ute.";
  const note = page.getByLabel("Why you're a good fit (optional)");
  await note.fill("Call me on 0412 345 678");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(
    page.getByText(
      "Take out the phone number. Businesses reach you through Shifta.",
    ),
  ).toBeVisible();
  await note.fill(pitch);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Applied for 1 shift" }),
  ).toBeVisible();
  await expect(page.getByText(`Your note: ${pitch}`)).toBeVisible();
  await expectAccessible(page);

  // A manager sees him among the applicants and books him.
  await page.context().clearCookies();
  await signInAsDemo(page, "Lisa Nguyen");
  await page.goto(`/business/jobs/${jobId}`);
  const applicants = page.getByRole("region", { name: "Applicants" });
  await expect(applicants.getByText("Liam O.", { exact: true })).toBeVisible();
  await expect(applicants.getByText("White Card")).toBeVisible();
  await expect(applicants.getByText(pitch)).toBeVisible();
  await expectAccessible(page);
  await applicants
    .getByRole("button", { name: "Book 1 shift for Liam O." })
    .click();
  await expect(page.getByText("Booked Liam O. for 1 shift.")).toBeVisible();
  const booked = page.getByRole("region", { name: "Booked" });
  await expect(booked.getByText("Liam O'Brien", { exact: true })).toBeVisible();
  await expect(
    booked.getByRole("link", { name: "+61 491 570 006" }),
  ).toBeVisible();
  await expect(page.getByText("1 of 1 booked")).toBeVisible();

  // He's emailed (no app notifications), and now sees the address and who
  // to report to.
  const { data: emails } = await serviceClient()
    .from("dev_outbox")
    .select("body")
    .eq("channel", "email")
    .eq("recipient", "liam.obrien@demo.test")
    .like("body", `%You're booked%/worker/shifts/${jobId}`);
  expect(emails).toHaveLength(1);
  await page.context().clearCookies();
  await signInAsDemo(page, "Liam O'Brien");
  await page.goto(`/worker/shifts/${jobId}`);
  await expect(
    page.getByRole("heading", { name: "You're booked on 1 shift" }),
  ).toBeVisible();
  await expect(
    page.getByText("42 Parramatta Rd, Granville NSW 2142"),
  ).toBeVisible();
  await expect(page.getByText(/Report to Mark Davies/)).toBeVisible();
  await expectAccessible(page);
  const calendar = await page.request.get(`/worker/shifts/${jobId}/calendar`);
  expect(calendar.status()).toBe(200);
  expect(calendar.headers()["content-type"]).toContain("text/calendar");
  expect(await calendar.text()).toContain(
    "LOCATION:42 Parramatta Rd\\, Granville NSW 2142",
  );

  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "My shifts" })
    .click();
  await expect(
    page
      .getByRole("region", { name: "Booked" })
      .getByRole("link", {
        name: /Restoration technician.*Harbour Restoration/,
      })
      .first(),
  ).toBeVisible();
  await expectAccessible(page);
});

test("a worker the business has had before ranks higher, for each shift they worked (Audit 04)", async () => {
  const { jobId, shiftId } = await postTestJob({
    business: "Harbour Restoration",
    site: "Granville flood job",
    category: "Restoration technician",
    fillMode: "pick",
  });
  posted.push(jobId);
  const service = serviceClient();
  const [{ data: ethan }, { data: business }, { data: category }] =
    await Promise.all([
      service
        .from("workers")
        .select("id, rating_avg, reliability_score")
        .eq("legal_first_name", "Ethan")
        .eq("legal_last_name", "Murphy")
        .single(),
      service
        .from("businesses")
        .select("id")
        .eq("trading_name", "Harbour Restoration")
        .single(),
      service
        .from("categories")
        .select("id")
        .eq("name", "Restoration technician")
        .single(),
    ]);
  const { data: experience } = await service
    .from("worker_categories")
    .select("years_experience")
    .eq("worker_id", ethan!.id)
    .eq("category_id", category!.id)
    .single();
  // Ethan's shifts with Harbour Restoration with the hours approved (the
  // demo has one), as "Worked with you" counts them.
  const { count: worked } = await service
    .from("timesheets")
    .select("id, jobs!inner(business_id)", { count: "exact", head: true })
    .eq("worker_id", ethan!.id)
    .eq("jobs.business_id", business!.id)
    .in("status", [...PAYABLE_STATUSES]);
  expect(worked).toBeGreaterThan(0);
  const { data: match } = await service
    .from("shift_matches")
    .select("rank_score, favourite, distance_km")
    .eq("shift_id", shiftId)
    .eq("worker_id", ethan!.id)
    .single();
  const ratingOf = (value: number | string | null) =>
    value === null ? null : Number(value);
  expect(Number(match!.rank_score)).toBeCloseTo(
    rankScore({
      favourite: match!.favourite,
      shiftsWithBusiness: worked!,
      rating: ratingOf(ethan!.rating_avg),
      reliability: ratingOf(ethan!.reliability_score),
      distanceKm: Number(match!.distance_km ?? 0),
      yearsExperience: experience!.years_experience,
    }),
    0,
  );
});

test("first in: the first worker to accept is booked, and the next is told it's full", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const { jobId } = await postTestJob({
    business: "Westside Cleaning",
    site: "Blacktown office tower",
    category: "Commercial cleaner",
    fillMode: "auto",
  });
  posted.push(jobId);

  // Fatima opens it first...
  const fatima = await pageAs(browser, "Fatima Al-Sayed");
  await fatima.goto(`/worker/shifts/${jobId}`);
  await expect(
    fatima.getByRole("button", { name: "Accept this shift" }),
  ).toBeVisible();

  // ...but Hannah accepts before her and is booked straight away.
  await signInAsDemo(page, "Hannah Schmidt");
  await page.goto(`/worker/shifts/${jobId}`);
  await expect(
    page.getByRole("heading", { name: "Take this work" }),
  ).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Accept this shift" }).click();
  await expect(
    page.getByRole("heading", { name: "You're booked on 1 shift" }),
  ).toBeVisible();
  await expect(page.getByText(/Blacktown NSW/)).toBeVisible();

  await fatima.getByRole("button", { name: "Accept this shift" }).click();
  await expect(
    fatima.getByText("1 shift had already filled up."),
  ).toBeVisible();
  await fatima.context().close();

  // Whoever posted it hears it's fully booked.
  const service = serviceClient();
  const { data: job } = await service
    .from("jobs")
    .select("posted_by")
    .eq("id", jobId)
    .single();
  const { data: poster } = await service
    .from("profiles")
    .select("email")
    .eq("id", job!.posted_by)
    .single();
  const { data: emails } = await service
    .from("dev_outbox")
    .select("subject, body")
    .eq("channel", "email")
    .eq("recipient", poster!.email)
    .like("body", `%/business/jobs/${jobId}`);
  expect(emails?.map((email) => email.subject)).toEqual([
    "All booked: Commercial cleaner at Blacktown office tower",
  ]);
});

test("a first applicant's email that couldn't be saved goes at the next check (Codex re-check)", async ({
  request,
}) => {
  const { jobId, shiftId } = await postTestJob({
    business: "Harbour Restoration",
    site: "Granville flood job",
    category: "Restoration technician",
    fillMode: "pick",
  });
  posted.push(jobId);
  // Liam applied, but the email to whoever posted the job couldn't be
  // saved, as when the database was busy.
  const service = serviceClient();
  const { data: liam } = await service
    .from("workers")
    .select("id")
    .eq("legal_first_name", "Liam")
    .eq("legal_last_name", "O'Brien")
    .single();
  await service
    .from("applications")
    .insert({ shift_id: shiftId, worker_id: liam!.id });
  const { data: job } = await service
    .from("jobs")
    .select("posted_by")
    .eq("id", jobId)
    .single();
  const { data: poster } = await service
    .from("profiles")
    .select("email")
    .eq("id", job!.posted_by!)
    .single();
  const emails = async () => {
    const { data } = await service
      .from("dev_outbox")
      .select("subject")
      .eq("channel", "email")
      .eq("recipient", poster!.email)
      .like("body", `%/business/jobs/${jobId}`);
    return (data ?? []).map((email) => email.subject);
  };
  expect(await emails()).toEqual([]);

  // Checked twice, as the job runs every five minutes: it goes once.
  for (const _ of [1, 2]) {
    const response = await request.get("/api/cron/callouts", {
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
    });
    expect(response.status()).toBe(200);
  }
  expect(await emails()).toEqual([
    "Your first applicant: Restoration technician at Granville flood job",
  ]);
  const { data: told } = await service
    .from("jobs")
    .select("first_applicant_emailed_at")
    .eq("id", jobId)
    .single();
  expect(told?.first_applicant_emailed_at).toEqual(expect.any(String));
});

// Codex re-check: an email held for quiet hours went out after the job had
// changed.
test("a first applicant's email that's no longer true when it's due isn't sent", async ({
  request,
}) => {
  const { jobId, shiftId } = await postTestJob({
    business: "Harbour Restoration",
    site: "Granville flood job",
    category: "Restoration technician",
    fillMode: "pick",
  });
  posted.push(jobId);
  // Saved while someone had applied, and held for quiet hours; nobody's
  // applied now.
  const service = serviceClient();
  const { data: job } = await service
    .from("jobs")
    .update({ first_applicant_emailed_at: new Date().toISOString() })
    .eq("id", jobId)
    .select("posted_by")
    .single();
  const { data: held } = await service
    .from("notifications")
    .insert({
      profile_id: job!.posted_by!,
      template: "first_applicant",
      title:
        "Your first applicant: Restoration technician at Granville flood job",
      body: "Someone has applied for Restoration technician.",
      message: "Someone has applied for Restoration technician.",
      url: `/business/jobs/${jobId}`,
      send_after: new Date(Date.now() - 60_000).toISOString(),
      dedupe_key: `first_applicant:${jobId}`,
      shift_ids: [shiftId],
    })
    .select("id")
    .single();

  const response = await request.get("/api/cron/notifications", {
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  expect(response.status()).toBe(200);
  const { data: after } = await service
    .from("notifications")
    .select("withdrawn_reason, dedupe_key, delivered_at")
    .eq("id", held!.id)
    .single();
  expect(after).toEqual({
    withdrawn_reason: "job_changed",
    dedupe_key: null,
    delivered_at: null,
  });
  // The next to apply is the first the business hears of.
  const { data: told } = await service
    .from("jobs")
    .select("first_applicant_emailed_at")
    .eq("id", jobId)
    .single();
  expect(told?.first_applicant_emailed_at).toBeNull();
});
