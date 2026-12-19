import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import { expect, test, type Page } from "@playwright/test";

import {
  quickSignUp,
  serviceClient,
  signInAsDemo,
  signInAsNewWorker,
} from "./helpers";

// ID files (audit 03): what the form shows is what it saves, and once our
// team has checked them, every file of that kind goes, including ones
// replaced or never saved. An unfinished sign-up's go after 90 days (owner,
// 16/12/2026), and they're asked for them again. A worker's photo goes up
// only as a clean copy (Codex focused re-check).

const ASSETS = "scripts/seed/assets";
const KEPT =
  "We've kept your earlier file: save to keep it, or choose another.";
const IDENTITY_STORAGE = "**/storage/v1/object/identity/**";

/** A new worker through the quick sign-up, ready for the ID steps. */
async function newWorker(page: Page) {
  const email = await signInAsNewWorker(page);
  await page.goto("/worker/onboarding/start");
  await quickSignUp(page);
  return workerIdFor(email);
}

async function workerIdFor(email: string) {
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
  return worker!.id as string;
}

async function savedIdPath(workerId: string) {
  const { data } = await serviceClient()
    .from("identity_checks")
    .select("document_path")
    .eq("worker_id", workerId)
    .single();
  return data!.document_path as string | null;
}

/** The files in the worker's ID folder. */
async function idFolder(workerId: string) {
  const { data } = await serviceClient()
    .storage.from("identity")
    .list(workerId, { limit: 100 });
  return (data ?? []).map((file) => `${workerId}/${file.name}`);
}

/** A file uploaded straight to their ID folder and never saved. */
async function unsavedUpload(workerId: string, prefix: string) {
  const path = `${workerId}/${prefix}-${randomUUID()}.png`;
  const { error } = await serviceClient()
    .storage.from("identity")
    .upload(path, Buffer.from("not really a photo"), {
      contentType: "image/png",
    });
  expect(error).toBeNull();
  return path;
}

/** The files in the worker's photo folder. */
async function photoFolder(workerId: string) {
  const { data } = await serviceClient()
    .storage.from("worker-photos")
    .list(workerId, { limit: 100 });
  return (data ?? []).map((file) => `${workerId}/${file.name}`);
}

/**
 * Opens a page with uploads once its JavaScript is running: a file chosen
 * before then isn't uploaded (nobody picks a file that fast, but a test can).
 */
async function openForUploads(page: Page, path: string) {
  await page.goto(path, { waitUntil: "networkidle" });
}

async function chooseFile(page: Page, inputId: string, file: string) {
  await page.locator(`#${inputId}`).setInputFiles(`${ASSETS}/${file}`);
}

const field = (page: Page, inputId: string) =>
  page.locator(`#${inputId}`).locator("..");

test("a new ID file that doesn't upload keeps the earlier one, and the check deletes them all", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const workerId = await newWorker(page);

  await openForUploads(page, "/worker/onboarding/identity");
  await page.getByLabel("Driver licence").check();
  await chooseFile(page, "document", "photo-id.png");
  await expect(field(page, "document").getByText(/^Uploaded/)).toBeVisible();
  await chooseFile(page, "selfie", "photo-3.jpg");
  await expect(field(page, "selfie").getByText(/^Uploaded/)).toBeVisible();
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(page).toHaveURL(/\/right-to-work$/);
  const first = await savedIdPath(workerId);
  expect(first).toMatch(/\/id-document-/);

  // Back to change it. Storage refuses the new file, then the connection
  // drops, then it isn't a photo or PDF: each time the earlier one stays.
  await openForUploads(page, "/worker/onboarding/identity");
  await expect(field(page, "document").getByText("Uploaded")).toBeVisible();
  await page.route(IDENTITY_STORAGE, (route) =>
    route.fulfill({ status: 500, json: { message: "Storage is down" } }),
  );
  await chooseFile(page, "document", "certificate.png");
  const failed = `The upload didn't work. Check your connection and try again. ${KEPT}`;
  await expect(page.getByText(failed)).toBeVisible();
  await expect(field(page, "document").getByText("Uploaded")).toBeVisible();
  await page.unroute(IDENTITY_STORAGE);
  await page.route(IDENTITY_STORAGE, (route) => route.abort());
  await chooseFile(page, "document", "certificate.png");
  await expect(page.getByText(failed)).toBeVisible();
  await page.unroute(IDENTITY_STORAGE);
  await page.locator("#document").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("not a photo"),
  });
  await expect(
    page.getByText(`Choose a photo or a PDF. ${KEPT}`),
  ).toBeVisible();

  // Saving now keeps the earlier one, as the form says.
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(page).toHaveURL(/\/right-to-work$/);
  expect(await savedIdPath(workerId)).toBe(first);

  // Trying again works, and the new one is saved.
  await openForUploads(page, "/worker/onboarding/identity");
  await chooseFile(page, "document", "certificate.png");
  await expect(
    field(page, "document").getByText("Uploaded certificate.png"),
  ).toBeVisible();
  await expect(page.getByText(KEPT)).toHaveCount(0);
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(page).toHaveURL(/\/right-to-work$/);
  const second = await savedIdPath(workerId);
  expect(second).toMatch(/\/id-document-/);
  expect(second).not.toBe(first);

  // Before the check: the one it replaced, and one never saved, are still
  // there; our team sees the one that was saved.
  const unsaved = await unsavedUpload(workerId, "selfie");
  expect(await idFolder(workerId)).toEqual(
    expect.arrayContaining([first, second, unsaved]),
  );
  await page.context().clearCookies();
  await signInAsDemo(page, "Alex Morgan");
  await page.goto(`/admin/workers/${workerId}`);
  const identity = page.locator("section#identity");
  await expect(
    identity.locator(`img[src*="${second!.split("/")[1]}"]`),
  ).toBeVisible();

  await identity
    .getByLabel(/ID matches/)
    .first()
    .check();
  await page.getByLabel(/Last 4 characters/).fill("7731");
  await identity.getByRole("button", { name: "Save decision" }).click();
  await expect(
    page.getByText("ID verified. The images have been deleted."),
  ).toBeVisible();
  expect(
    (await idFolder(workerId)).filter((path) =>
      /\/(id-document|selfie)-/.test(path),
    ),
  ).toEqual([]);
});

test("a citizen's earlier document stays when a new one doesn't upload", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const workerId = await newWorker(page);

  await openForUploads(page, "/worker/onboarding/right-to-work");
  await page.getByLabel("Australian citizen").check();
  await page.getByLabel("Australian passport").check();
  await chooseFile(page, "evidence", "certificate.png");
  await expect(field(page, "evidence").getByText(/^Uploaded/)).toBeVisible();
  await page.route(IDENTITY_STORAGE, (route) => route.abort());
  await chooseFile(page, "evidence", "photo-id.png");
  await expect(
    page.getByText(
      `The upload didn't work. Check your connection and try again. ${KEPT}`,
    ),
  ).toBeVisible();
  await expect(
    field(page, "evidence").getByText("Uploaded certificate.png"),
  ).toBeVisible();
  await page.unroute(IDENTITY_STORAGE);
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(page).toHaveURL(/\/tickets$/);
  const { data: rights } = await serviceClient()
    .from("work_rights")
    .select("evidence_path")
    .eq("worker_id", workerId)
    .single();
  expect(await idFolder(workerId)).toEqual([rights!.evidence_path]);
});

test("an unfinished sign-up whose ID photos were deleted is asked for them again", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const workerId = await newWorker(page);
  await openForUploads(page, "/worker/onboarding/identity");
  await page.getByLabel("Driver licence").check();
  await chooseFile(page, "document", "photo-id.png");
  await expect(field(page, "document").getByText(/^Uploaded/)).toBeVisible();
  await chooseFile(page, "selfie", "photo-3.jpg");
  await expect(field(page, "selfie").getByText(/^Uploaded/)).toBeVisible();
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(page).toHaveURL(/\/right-to-work$/);

  // 90 days on and still not sent for checking, the hourly job deletes them
  // (which files are due is in the database tests) and records it.
  const { error } = await serviceClient()
    .storage.from("identity")
    .remove(await idFolder(workerId));
  expect(error).toBeNull();
  const job = await page.request.get("/api/cron/compliance", {
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  expect(job.status()).toBe(200);

  await page.goto("/worker/onboarding/identity");
  await expect(
    page.getByText(
      "We deleted your ID photos, as you hadn't finished signing up within 90 days of uploading them.",
    ),
  ).toBeVisible();
  await expect(field(page, "document").getByText(/^Uploaded/)).toHaveCount(0);
  await page.goto("/worker/onboarding/submit");
  await expect(
    page.getByRole("link", { name: "Finish Photo ID" }),
  ).toBeVisible();
});

test("a worker's photo goes up only as a clean copy, and the store takes nothing else (Codex focused re-check)", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const workerId = await newWorker(page);
  await openForUploads(page, "/worker/onboarding/about");

  // A photo this browser can't redraw (HEIC outside Safari, say) isn't sent
  // as it is, with where it was taken and all.
  await page.locator("#photo").setInputFiles({
    name: "IMG_0001.heic",
    mimeType: "image/heic",
    buffer: Buffer.from("a photo this browser can't read"),
  });
  await expect(
    page.getByText(
      "We couldn't read that photo on this device. Choose a different photo, or take a new one.",
    ),
  ).toBeVisible();
  expect(await photoFolder(workerId)).toEqual([]);

  // One it can redraw goes up as a JPEG, whatever it was.
  await chooseFile(page, "photo", "certificate.png");
  await expect(
    field(page, "photo").getByText("Uploaded certificate.png"),
  ).toBeVisible();
  const uploaded = await photoFolder(workerId);
  expect(uploaded).toHaveLength(1);
  expect(uploaded[0]).toMatch(/\/photo-[0-9a-f-]{36}\.jpg$/);

  // And the store itself takes only JPEGs.
  const { error } = await serviceClient()
    .storage.from("worker-photos")
    .upload(
      `${workerId}/photo-${randomUUID()}.png`,
      readFileSync(`${ASSETS}/certificate.png`),
      { contentType: "image/png" },
    );
  expect(error?.message).toMatch(/mime type/i);
});
