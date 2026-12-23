import { expect, test, type Page } from "@playwright/test";

import {
  enterEmailedCode,
  randomEmail,
  readCodeFromOutbox,
  serviceClient,
  signInAsNewWorker,
} from "./helpers";

/**
 * Holds the page's server actions (its POSTs) until released, like a slow
 * connection, and counts them.
 */
async function holdRequests(page: Page, pathname: string) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let sent = 0;
  await page.route(
    (url) => url.pathname === pathname,
    async (route) => {
      if (route.request().method() === "POST") {
        sent += 1;
        await held;
      }
      await route.continue();
    },
  );
  return { release, sent: () => sent };
}

/** "Send a new code", after the second Supabase waits between codes. */
async function sendNewCode(page: Page) {
  await page.waitForTimeout(1_100);
  await page.getByRole("button", { name: "Send a new code" }).click();
  await expect(page.getByText("We've sent a new code.")).toBeVisible();
}

/** How many codes went to this address since then. */
async function codesSent(recipient: string, since: Date) {
  const { count } = await serviceClient()
    .from("dev_outbox")
    .select("id", { count: "exact", head: true })
    .eq("recipient", recipient)
    .gte("created_at", new Date(since.getTime() - 1000).toISOString());
  return count ?? 0;
}

test.describe("sign-in", () => {
  test("a new worker registers from the home page with an email code", async ({
    page,
  }) => {
    const email = randomEmail("worker");
    await page.goto("/");
    await page
      .getByRole("main")
      .getByRole("link", { name: "Find work" })
      .first()
      .click();
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Find casual work in Sydney",
      }),
    ).toBeVisible();
    // Email only: there's no mobile sign-in (owner, 31/10/2026).
    await expect(page.getByLabel("Mobile number")).toHaveCount(0);

    await page.getByLabel("First name").fill("Ava");
    await page.getByLabel("Last name").fill("Chen");
    await page.getByLabel("Email address").fill(email);
    const sentAfter = new Date();
    await page.getByRole("button", { name: "Email me a code" }).click();
    await enterEmailedCode(page, email, sentAfter, "Continue");

    // Straight on to the quick sign-up.
    await expect(page).toHaveURL(/\/worker\/onboarding\/start$/);
    await expect(
      page.getByRole("heading", { name: "Two quick things" }),
    ).toBeVisible();
  });

  test("someone new who signs in instead is asked to finish signing up", async ({
    page,
  }) => {
    await signInAsNewWorker(page);
    await expect(
      page.getByRole("heading", { name: "Finish signing up" }),
    ).toBeVisible();
  });

  test("a new business signs up with an email code and lands in the business area", async ({
    page,
  }) => {
    const email = randomEmail("owner");
    await page.goto("/login?as=business");
    await expect(
      page.getByRole("heading", { level: 1, name: "Hire staff" }),
    ).toBeVisible();

    await page.getByLabel("Email address").fill(email);
    await page.getByRole("button", { name: "Email me a code" }).click();
    await expect(
      page.getByRole("heading", { name: "Check your email" }),
    ).toBeVisible();
    await expect(
      page.getByText(`We sent a 6-digit code to ${email}`),
    ).toBeVisible();

    const code = await readCodeFromOutbox(page, email);
    await page.getByLabel("6-digit code").fill(code);
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page).toHaveURL(/\/business$/);
  });

  test("a wrong code is rejected with a clear message", async ({ page }) => {
    await page.goto("/login?as=worker");
    await page.getByLabel("Email address").fill(randomEmail("wrong"));
    await page.getByRole("button", { name: "Email me a code" }).click();
    await page.getByLabel("6-digit code").fill("000000");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("That code didn't work")).toBeVisible();
  });

  test("a mistyped email address is caught before sending", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.getByLabel("Email address").fill("casey@example");
    await page.getByRole("button", { name: "Email me a code" }).click();
    await expect(
      page.getByText("Enter an email address, like name@example.com."),
    ).toBeVisible();
    await expect(page.getByLabel("6-digit code")).toHaveCount(0);
  });

  test("the sign-in link in the email works too", async ({ page }) => {
    const email = randomEmail("link");
    await page.goto("/login?as=business");
    await page.getByLabel("Email address").fill(email);
    await page.getByRole("button", { name: "Email me a code" }).click();
    await expect(
      page.getByRole("heading", { name: "Check your email" }),
    ).toBeVisible();

    await page.goto(`/dev/outbox?to=${encodeURIComponent(email)}`);
    await page.getByRole("link", { name: "Open sign-in link" }).first().click();

    // Opening the link alone doesn't sign in (email scanners open links too).
    await expect(
      page.getByRole("heading", { name: /^Sign in to / }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/business$/);
  });

  // While a code is on its way the address can't change, a double tap sends
  // one request, and a new code goes where the screen says (audit 03).
  test("the email can't change while the code is sent, and a new code goes to the same address", async ({
    page,
  }) => {
    const first = randomEmail("worker");
    const second = randomEmail("worker");
    const since = new Date();
    await page.goto("/login?as=worker");
    const send = page.getByRole("button", { name: "Email me a code" });
    await expect(send).toBeEnabled();
    const slow = await holdRequests(page, "/login");
    const field = page.getByLabel("Email address");
    await field.fill(first);
    await send.dblclick();
    await expect(field).not.toBeEditable();
    slow.release();

    await expect(
      page.getByRole("heading", { name: "Check your email" }),
    ).toBeVisible();
    await expect(
      page.getByText(`We sent a 6-digit code to ${first}`),
    ).toBeVisible();
    expect(slow.sent()).toBe(1);
    await expect.poll(() => codesSent(first, since)).toBe(1);
    await sendNewCode(page);
    await expect.poll(() => codesSent(first, since)).toBe(2);

    // A different email starts again, and everything follows it.
    await page.getByRole("button", { name: "Use a different email" }).click();
    await field.fill(second);
    await send.click();
    await expect(
      page.getByText(`We sent a 6-digit code to ${second}`),
    ).toBeVisible();
    await sendNewCode(page);
    await expect.poll(() => codesSent(second, since)).toBe(2);
    expect(await codesSent(first, since)).toBe(2);
  });

  test("registering, the details can't change while the code is sent", async ({
    page,
  }) => {
    const email = randomEmail("worker");
    const since = new Date();
    await page.goto("/register/worker");
    const send = page.getByRole("button", { name: "Email me a code" });
    await expect(send).toBeEnabled();
    const slow = await holdRequests(page, "/register/worker");
    await page.getByLabel("First name").fill("Ava");
    await page.getByLabel("Last name").fill("Chen");
    await page.getByLabel("Email address").fill(email);
    await send.dblclick();
    await expect(page.getByLabel("First name")).not.toBeEditable();
    await expect(page.getByLabel("Email address")).not.toBeEditable();
    slow.release();

    await expect(
      page.getByText(`We sent a 6-digit code to ${email}`),
    ).toBeVisible();
    expect(slow.sent()).toBe(1);
    await sendNewCode(page);
    await expect.poll(() => codesSent(email, since)).toBe(2);
    const { data: started } = await serviceClient()
      .from("profiles")
      .select("full_name")
      .eq("email", email);
    expect(started).toEqual([{ full_name: "Ava Chen" }]);
  });

  test("signed-out visitors are sent to sign in", async ({ page }) => {
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/login\?next=%2Fadmin/);
  });

  test("a worker can't open the admin or business areas", async ({ page }) => {
    await signInAsNewWorker(page);

    await page.goto("/admin");
    await expect(page).toHaveURL(/\/worker$/);
    await page.goto("/business");
    await expect(page).toHaveURL(/\/worker$/);

    // Sign out is in Settings, which is always on show.
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Sign out" }).first().click();
    await expect(page).toHaveURL(/\/$/);
    await page.goto("/worker");
    await expect(page).toHaveURL(/\/login/);
  });
});
