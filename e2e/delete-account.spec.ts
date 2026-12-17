import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import {
  bookTestWorker,
  enterEmailedCode,
  expectAccessible,
  postTestJob,
  releaseTestJob,
  serviceClient,
  signInAsDemo,
  signInAsNewBusiness,
  signInAsNewWorker,
} from "./helpers";

// Delete my account (owner, 14/11/2026; both app stores require it).

const posted: string[] = [];
test.afterEach(async () => {
  for (const jobId of posted.splice(0)) await releaseTestJob(jobId);
});

/** Presses Delete my account and confirms, ending on the goodbye page. */
async function deleteAccount(page: Page) {
  await page.getByRole("button", { name: "Delete my account" }).click();
  await page
    .getByRole("dialog", { name: "Delete your account?" })
    .getByRole("button", { name: "Delete my account" })
    .click();
  await expect(page).toHaveURL(/\/account-closed$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Your account is deleted" }),
  ).toBeVisible();
}

async function closedProfile(email: string) {
  const service = serviceClient();
  const { data: profile } = await service
    .from("profiles")
    .select("id, closed_at, archived_at")
    .eq("email", email)
    .single();
  const { data: auth } = await service.auth.admin.getUserById(profile!.id);
  return { profile: profile!, bannedUntil: auth.user?.banned_until ?? null };
}

/** An ID photo in the worker's ID folder that we haven't checked yet. */
async function uncheckedIdPhoto(email: string) {
  const service = serviceClient();
  const { data: profile } = await service
    .from("profiles")
    .select("id")
    .eq("email", email)
    .single();
  const { data: worker } = await service
    .from("workers")
    .select("id")
    .eq("profile_id", profile!.id)
    .single();
  const { error } = await service.storage
    .from("identity")
    .upload(
      `${worker!.id}/id-document-${randomUUID()}.png`,
      Buffer.from("a photo"),
      { contentType: "image/png" },
    );
  expect(error).toBeNull();
  return worker!.id as string;
}

/** An email held for later, as in quiet hours. */
async function heldMessage(email: string, title: string) {
  const service = serviceClient();
  const { data: profile } = await service
    .from("profiles")
    .select("id")
    .eq("email", email)
    .single();
  const { data, error } = await service
    .from("notifications")
    .insert({
      profile_id: profile!.id,
      template: "booked",
      title,
      body: "Held overnight.",
      message: "Held overnight.",
      channels: ["email"],
      send_after: new Date(Date.now() + 3_600_000).toISOString(),
    })
    .select("id")
    .single();
  expect(error).toBeNull();
  return data!.id as string;
}

test("a new worker deletes their account, and can't sign in to it again", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const email = await signInAsNewWorker(page);
  // Once its JavaScript runs: a link tapped before then can be missed.
  await page.goto("/worker/settings", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Delete my account" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Delete my account" }),
  ).toBeVisible();
  await expect(
    page.getByText("We keep the records the law requires"),
  ).toBeVisible();
  await expectAccessible(page);

  const folder = await uncheckedIdPhoto(email);
  const title = `Held for ${email}`;
  const held = await heldMessage(email, title);
  await deleteAccount(page);
  await expectAccessible(page);
  const { profile, bannedUntil } = await closedProfile(email);
  expect(profile.closed_at).not.toBeNull();
  expect(profile.archived_at).not.toBeNull();
  expect(bannedUntil).not.toBeNull();
  // ID we hadn't checked yet goes with the account.
  const service = serviceClient();
  const { data: idFiles } = await service.storage.from("identity").list(folder);
  expect(idFiles).toEqual([]);

  // A message held before they left isn't sent once its time comes.
  await service
    .from("notifications")
    .update({ send_after: new Date().toISOString() })
    .eq("id", held);
  const job = await page.request.get("/api/cron/notifications", {
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  expect(job.status()).toBe(200);
  const { data: message } = await service
    .from("notifications")
    .select("sent_at")
    .eq("id", held)
    .single();
  expect(message!.sent_at).not.toBeNull();
  const { data: emailed } = await service
    .from("dev_outbox")
    .select("id")
    .eq("subject", title);
  expect(emailed).toEqual([]);

  // A new code still goes out, but it doesn't open the account.
  await page.goto("/login?as=worker");
  await page.getByLabel("Email address").fill(email);
  const sentAfter = new Date();
  await page.getByRole("button", { name: "Email me a code" }).click();
  await enterEmailedCode(page, email, sentAfter);
  await expect(page.getByText(/This account was deleted/)).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

test("a closed account's files that couldn't be deleted go with the hourly job, and our team sees them until then", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const email = await signInAsNewWorker(page);
  await page.goto("/worker/settings/delete-account", {
    waitUntil: "networkidle",
  });
  await deleteAccount(page);
  // One the deletion missed, as if Storage was down two hours ago.
  const folder = await uncheckedIdPhoto(email);
  const service = serviceClient();
  await service
    .from("profiles")
    .update({ closed_at: new Date(Date.now() - 2 * 3_600_000).toISOString() })
    .eq("email", email);

  await page.context().clearCookies();
  await signInAsDemo(page, "Alex Morgan");
  await page.goto("/admin");
  await expect(page.getByText(/waiting to be deleted/)).toBeVisible();
  await expectAccessible(page);

  const job = await page.request.get("/api/cron/compliance", {
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  expect(job.status()).toBe(200);
  const { data: idFiles } = await service.storage.from("identity").list(folder);
  expect(idFiles).toEqual([]);
  await page.reload();
  await expect(
    page.getByRole("heading", { level: 1, name: "Dashboard" }),
  ).toBeVisible();
  await expect(page.getByText(/waiting to be deleted/)).toHaveCount(0);
});

test("a worker with a shift booked cancels it first", async ({ page }) => {
  const job = await postTestJob({
    business: "Harbour Restoration",
    site: "Granville flood job",
    category: "Restoration technician",
    fillMode: "pick",
  });
  posted.push(job.jobId);
  await bookTestWorker(job.shiftId, "Ahmed Hassan");

  await signInAsDemo(page, "Ahmed Hassan");
  await page.goto("/worker/settings/delete-account");
  await expect(
    page.getByText(/You have (a shift|\d+ shifts) booked\. Cancel/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Delete my account" }),
  ).toHaveCount(0);
  await expectAccessible(page);
});

test("a business's only owner is told it closes too, once its shifts are cancelled", async ({
  page,
}) => {
  const job = await postTestJob({
    business: "Harbour Restoration",
    site: "Granville flood job",
    category: "Restoration technician",
    fillMode: "pick",
  });
  posted.push(job.jobId);

  await signInAsDemo(page, "Mark Davies");
  await page.goto("/business/settings");
  await page.getByRole("link", { name: "Delete my account" }).click();
  await expect(
    page.getByText("Harbour Restoration closes too, for everyone on your team"),
  ).toBeVisible();
  await expect(
    page.getByText(/Harbour Restoration has (a shift|\d+ shifts) coming up/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Delete my account" }),
  ).toHaveCount(0);
  await expectAccessible(page);
});

test("a new business user deletes their account", async ({ page }) => {
  const email = await signInAsNewBusiness(page);
  await page.goto("/business/settings");
  await page.getByRole("link", { name: "Delete my account" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Delete my account" }),
  ).toBeVisible();
  await deleteAccount(page);
  const { profile, bannedUntil } = await closedProfile(email);
  expect(profile.closed_at).not.toBeNull();
  expect(bannedUntil).not.toBeNull();
});

test("the website says how to delete an account", async ({ page }) => {
  await page.goto("/delete-account");
  await expect(
    page.getByRole("heading", { level: 1, name: "Delete your account" }),
  ).toBeVisible();
  await expect(
    page.getByText("Press “Delete my account”, and confirm."),
  ).toBeVisible();
  await expectAccessible(page);
  await page.goto("/privacy");
  await expect(
    page.getByRole("link", { name: "delete your account" }),
  ).toHaveAttribute("href", "/delete-account");
});
