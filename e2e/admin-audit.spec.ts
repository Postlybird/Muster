import { expect, test } from "@playwright/test";

import {
  createPendingWorker,
  expectAccessible,
  randomEmail,
  serviceClient,
  signInAsDemo,
} from "./helpers";

// Opening a worker's record is in the audit log, with the files it showed
// (brief §4.9).
test("opening a worker's record is logged, naming its files", async ({
  page,
}) => {
  const worker = await createPendingWorker();
  await signInAsDemo(page, "Alex Morgan");
  await page.goto(`/admin/workers/${worker.workerId}`);
  await expect(page.getByRole("heading", { name: worker.name })).toBeVisible();

  await page.goto(`/admin/audit?subject=${worker.profileId}&kind=views`);
  const entry = page
    .getByRole("row")
    .filter({ hasText: "Viewed: Worker details" })
    .first();
  await expect(entry).toBeVisible();
  await expect(entry).toContainText("Alex Morgan");
  await expect(entry).toContainText(worker.name);
  await expect(entry).toContainText(
    'documents: ["photo","citizenship evidence","photo ID","selfie"]',
  );
  await expectAccessible(page);
});

// A record with no files on it is logged too.
test("opening a record without files is logged", async ({ page }) => {
  const name = `Sam Nofiles${Math.floor(Math.random() * 1e6)}`;
  const supabase = serviceClient();
  const { data: created, error } = await supabase.auth.admin.createUser({
    email: randomEmail("nofiles"),
    email_confirm: true,
    user_metadata: { full_name: name },
  });
  if (error || !created.user) throw new Error(error?.message);
  const { data: worker } = await supabase
    .from("workers")
    .select("id")
    .eq("profile_id", created.user.id)
    .single();

  await signInAsDemo(page, "Alex Morgan");
  await page.goto(`/admin/workers/${worker!.id}`);
  await expect(page.getByRole("heading", { name })).toBeVisible();

  await page.goto(`/admin/audit?subject=${created.user.id}&kind=views`);
  const entries = page
    .getByRole("row")
    .filter({ hasText: "Viewed: Worker details" });
  await expect(entries.first()).toBeVisible();
  await expect(entries.filter({ hasText: "documents" })).toHaveCount(0);
});
