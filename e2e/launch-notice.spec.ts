import { expect, test } from "@playwright/test";

import {
  expectAccessible,
  quickSignUp,
  randomEmail,
  registerAs,
  serviceClient,
  signInAsDemo,
} from "./helpers";

// The launch notice (owner, 20/11/2026): the live site takes sign-ups
// before shifts start, and says so on every page. It's a site-wide setting,
// so these tests switch it on and off again; browser tests run one at a
// time (playwright.config.ts).

async function setNotice(on: boolean) {
  const { error } = await serviceClient()
    .from("settings")
    .update({ value: on })
    .eq("key", "launch_notice");
  expect(error).toBeNull();
}

test.describe("before we open for shifts", () => {
  test.beforeEach(async () => {
    await setNotice(true);
  });
  test.afterEach(async () => {
    await setNotice(false);
  });

  test("every page says when shifts start, and invites people to sign up", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("[data-site-banner]")).toContainText(
      "Shifts start in early 2027. Sign up now",
    );
    const callouts = page.locator("#call-outs");
    await expect(callouts).toContainText(
      "Shifts start in early 2027. From then, at any hour, we message",
    );
    await expect(callouts).toContainText(
      "you can choose from the workers who apply",
    );
    await page.getByText("How quickly can I get someone?").click();
    await expect(
      page.getByText(
        /^Shifts start in early 2027\. From then, matching workers can apply/,
      ),
    ).toBeVisible();
    await expectAccessible(page);

    await page.goto("/register/worker");
    await expect(
      page.getByText(
        "Shifts start in early 2027. Sign up now and we'll let you know as soon as they open.",
      ),
    ).toBeVisible();
  });

  test("a worker who has just signed up hears they'll be told when they can apply", async ({
    page,
  }) => {
    await registerAs(page, "worker", {
      first: "Isla",
      last: "Brown",
      email: randomEmail("worker"),
    });
    // Far from the demo's shifts, as on the live site before we open.
    await quickSignUp(page, { suburb: ["Hobart", "Hobart TAS 7000"] });
    await expect(
      page.getByText(
        "You're signed up. Shifts start in early 2027. We'll let you know as soon as you can apply for shifts. Until then, add your details below when you're ready, and we'll check them.",
      ),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Shifts start in early 2027. We'll let you know as soon as you can apply for shifts.",
        { exact: true },
      ),
    ).toBeVisible();
    // Everyone in the app has signed up, so the bar doesn't ask them to.
    const banner = page.locator("[data-site-banner]");
    await expect(banner).toContainText("Shifts start in early 2027.");
    await expect(banner).not.toContainText("Sign up");
    await expectAccessible(page);
  });

  test("workers and businesses hear what happens next", async ({ page }) => {
    await signInAsDemo(page, "Ava Wilson");
    await page.goto("/worker/onboarding/submit");
    await expect(
      page.getByText(
        /^Shifts start in early 2027\. Before then, we'll check your ID, right to work and tickets/,
      ),
    ).toBeVisible();

    await page.context().clearCookies();
    await signInAsDemo(page, "Lisa Nguyen");
    await expect(
      page.getByText(
        "Shifts start in early 2027. You can add your sites and set up your first shifts now, and we'll email you as soon as you can post them.",
      ),
    ).toBeVisible();
    await expectAccessible(page);

    // The email to everyone waits until the notice is off.
    await page.context().clearCookies();
    await signInAsDemo(page, "Alex Morgan");
    await page.goto("/admin/settings");
    const launch = page.getByRole("region", {
      name: "Tell everyone we're open",
    });
    await expect(
      launch.getByText("Switch off the launch notice above first."),
    ).toBeVisible();
    await expect(launch.getByRole("button")).toHaveCount(0);
  });
});

/**
 * Someone who has just signed up, first in line for the next "Email
 * everyone" (people are told in order of their account's id), at an
 * address the demo email service can't send to: at `busy.invalid` it's
 * too busy (tried again later), and any other `.invalid` is refused.
 */
async function signedUpAt(domain: string) {
  const service = serviceClient();
  const hex = Math.floor(Math.random() * 16 ** 12)
    .toString(16)
    .padStart(12, "0");
  const name = `Jo Launch${hex}`;
  const { data, error } = await service.auth.admin.createUser({
    id: `00000000-0000-4000-8000-${hex}`,
    email: randomEmail("launch"),
    email_confirm: true,
    user_metadata: { full_name: name },
  });
  if (error || !data.user) throw new Error(error?.message);
  const { error: changed } = await service
    .from("profiles")
    .update({ email: `launch.${hex}@${domain}` })
    .eq("id", data.user.id);
  expect(changed).toBeNull();
  return { id: data.user.id, name };
}

test("once we're open, an admin emails everyone who signed up, once each, and sees what really went (Audit 04)", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const busy = await signedUpAt("busy.invalid");
  const refused = await signedUpAt("nowhere.invalid");

  await signInAsDemo(page, "Alex Morgan");
  await page.goto("/admin/settings");
  // The demo starts with the notice off and NSW open.
  await expect(page.locator("[data-site-banner]")).not.toContainText(
    "Shifts start",
  );
  const launch = page.getByRole("region", {
    name: "Tell everyone we're open",
  });
  await launch
    .getByRole("button", { name: "Email everyone that we're open" })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Email everyone that we're open?",
  });
  await dialog.getByRole("button", { name: "Email them" }).click();
  // What really went, not just what was tried.
  await expect(
    page.getByText(
      /^This time, \d+ more people\. So far: \d+ sent, [1-9]\d* waiting to be sent, [1-9]\d* couldn't be sent\./,
    ),
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    launch.getByText(
      /^So far: \d+ sent, [1-9]\d* waiting to be sent, [1-9]\d* couldn't be sent\./,
    ),
  ).toBeVisible();

  // Each person once: a second message to the same person is the same row.
  const service = serviceClient();
  const { data: told } = await service
    .from("notifications")
    .select("profile_id")
    .like("dedupe_key", "launch_open:%");
  const people = (told ?? []).map((row) => row.profile_id);
  expect(new Set(people).size).toBe(people.length);
  // The busy service is tried again later; the refused address is given up.
  const { data: failing } = await service
    .from("notifications")
    .select("profile_id, sent_at, gave_up_at, last_error")
    .like("dedupe_key", "launch_open:%")
    .in("profile_id", [busy.id, refused.id]);
  const theirs = (id: string) => failing?.find((row) => row.profile_id === id);
  expect(theirs(busy.id)).toMatchObject({
    sent_at: null,
    gave_up_at: null,
    last_error: "email: The email service is busy",
  });
  expect(theirs(refused.id)).toMatchObject({
    gave_up_at: expect.any(String),
    last_error: expect.stringMatching(/^email: Couldn't deliver to /),
  });

  // Our team sees why, puts the address right, and tries again.
  await launch
    .getByRole("link", { name: "See why in Unsent messages" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Unsent messages" }),
  ).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: refused.name });
  await expect(row).toContainText("Couldn't deliver to");
  await expectAccessible(page);
  const fixed = randomEmail("launch.fixed");
  await service.from("profiles").update({ email: fixed }).eq("id", refused.id);
  await row.getByRole("button", { name: /^Try again/ }).click();
  await expect(page.getByText("Sent.", { exact: true })).toBeVisible();
  await expect(row).toHaveCount(0);
  const { data: emails } = await service
    .from("dev_outbox")
    .select("subject")
    .eq("channel", "email")
    .eq("recipient", fixed);
  expect(emails).toEqual([
    { subject: expect.stringMatching(/open for shifts$/) },
  ]);
});
