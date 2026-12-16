import { expect, test } from "@playwright/test";

import { expectAccessible } from "./helpers";

test("the home page leads with general and skilled labour, and call-outs come later", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 1, name: "Work, sorted." }),
  ).toBeVisible();
  await expect(
    page
      .getByText(
        "Connecting great businesses with great people, one shift at a time.",
      )
      .first(),
  ).toBeVisible();
  // The pictures of the app carry no labels (owner, 01/11/2026).
  await expect(page.getByRole("main")).not.toContainText(/example/i);

  // Our core service: general or skilled labour, from the live catalogue.
  const staff = page.getByRole("region", {
    name: "General or skilled labour, when you need it",
  });
  await expect(
    staff
      .getByRole("region", { name: "General labour" })
      .getByRole("listitem")
      .filter({ hasText: "General labourer" }),
  ).toBeVisible();
  await expect(
    staff
      .getByRole("region", { name: "General labour" })
      .getByRole("listitem")
      .filter({ hasText: "Restoration labourer" }),
  ).toBeVisible();
  await expect(
    staff
      .getByRole("region", { name: "Skilled labour" })
      .getByRole("listitem")
      .filter({ hasText: "Restoration technician" }),
  ).toBeVisible();
  // Work still waiting for its pay rates isn't offered here yet.
  await expect(
    staff.getByRole("listitem").filter({ hasText: "Forklift driver" }),
  ).toHaveCount(0);

  // Call-outs are an add-on, further down, with the extra pay.
  const callouts = page.getByRole("region", {
    name: "Someone off sick? Send a call-out.",
  });
  await expect(callouts.getByRole("listitem")).toHaveCount(4);
  await expect(callouts).toContainText("20% more an hour");
  const staffTop = (await staff.boundingBox())!.y;
  const calloutsTop = (await callouts.boundingBox())!.y;
  expect(calloutsTop).toBeGreaterThan(staffTop);

  // Each side's steps open with a tap.
  const steps = page.getByRole("region", {
    name: "Step by step, from sign-up to pay day",
  });
  await expect(
    steps
      .getByRole("tablist", { name: "Steps for businesses" })
      .getByRole("tab"),
  ).toHaveCount(6);
  await steps.getByRole("tab", { name: "Post your shift" }).click();
  await expect(
    steps.getByRole("heading", { name: "Post your shift" }),
  ).toBeVisible();
  await expect(steps).toContainText("You see the full cost");

  await steps.getByRole("tab", { name: "For workers" }).click();
  await steps.getByRole("tab", { name: "Add your documents" }).click();
  await expect(steps).toContainText("photo ID with a selfie");
  await expectAccessible(page);
  await steps.getByRole("link", { name: "Start your sign-up" }).click();
  await expect(page).toHaveURL(/\/register\/worker$/);

  // The footer's link for workers opens their side, from another page or
  // from this one.
  await page.goto("/#how-it-works-workers");
  const forWorkers = page.getByRole("tab", { name: "For workers" });
  const forBusinesses = page.getByRole("tab", { name: "For businesses" });
  await expect(forWorkers).toHaveAttribute("aria-selected", "true");
  const footer = page.getByRole("contentinfo");
  await footer
    .getByRole("link", { name: "How it works for businesses" })
    .click();
  await expect(forBusinesses).toHaveAttribute("aria-selected", "true");
  await footer.getByRole("link", { name: "How it works for workers" }).click();
  await expect(forWorkers).toHaveAttribute("aria-selected", "true");
});

test("every page offers sign in, and register as a business or worker", async ({
  page,
}) => {
  await page.goto("/faq");
  const menu = page.getByRole("button", { name: "Menu" });
  if (await menu.isVisible()) {
    // Phones and tablets: everything is in the menu (owner, 01/11/2026).
    await menu.click();
    const dialog = page.getByRole("dialog", { name: "Menu" });
    await expect(dialog.getByRole("link", { name: "Sign in" })).toBeVisible();
    await dialog.getByRole("button", { name: "Register" }).click();
    await expect(
      dialog.getByRole("link", { name: /Sign up as a worker/ }),
    ).toBeVisible();
    await expectAccessible(page);
    await dialog.getByRole("link", { name: /Sign up as a business/ }).click();
  } else {
    await page
      .getByRole("banner")
      .getByRole("link", { name: "Register" })
      .click();
    await expect(page).toHaveURL(/\/register$/);
    await page.getByRole("link", { name: /Sign up as a business/ }).click();
  }
  await expect(page).toHaveURL(/\/register\/business$/);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Create your business account",
    }),
  ).toBeVisible();
});

test("we're in Sydney for now, with no state-by-state pages", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByText(/On-demand staff · Sydney/i)).toBeVisible();
  await expect(page.locator("body")).not.toContainText(
    /Melbourne|Brisbane|Perth|Adelaide|Hobart|Darwin|Canberra|Locations/,
  );
  const gone = await page.goto("/locations");
  expect(gone?.status()).toBe(404);
});

test("each industry has a page with the work, and businesses choose the tickets", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("region", { name: "Industries we cover" })
    .getByRole("link", { name: "Restoration" })
    .click();
  await expect(page).toHaveURL(/\/industries\/restoration$/);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Restoration staff, sorted.",
    }),
  ).toBeVisible();
  // Businesses choose the tickets each job needs (owner, 16/11/2026), so
  // work types don't list any.
  await expect(
    page.getByText(/^You choose the tickets and licences each job needs\./),
  ).toBeVisible();
  // Restoration labourers and technicians (owner, 04/11/2026), both bookable.
  for (const name of ["Restoration labourer", "Restoration technician"]) {
    const workType = page.getByRole("listitem").filter({
      has: page.getByRole("heading", { name }),
    });
    await expect(workType).not.toContainText("Needs:");
    await expect(workType).not.toContainText("Coming soon");
  }

  // Only the industries we focus on are listed, each with a link to its
  // page, and work still waiting for its pay rates says so.
  await page.goto("/industries");
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: "Hospitality" })).toHaveCount(0);
  await main.getByRole("link", { name: "Warehousing and logistics" }).click();
  const forklift = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: "Forklift driver" }) });
  await expect(forklift).toContainText("Coming soon");
  await expect(
    page.getByRole("listitem").filter({
      has: page.getByRole("heading", { name: "Removalist offsider" }),
    }),
  ).not.toContainText("Coming soon");
  await expectAccessible(page);

  const archived = await page.goto("/industries/hospitality");
  expect(archived?.status()).toBe(404);
  const missing = await page.goto("/industries/not-an-industry");
  expect(missing?.status()).toBe(404);
});

test("questions are answered with the rules as they stand", async ({
  page,
}) => {
  await page.goto("/faq");
  const question = page
    .locator("details")
    .filter({ hasText: "What if I can't make a shift?" });
  await question.getByText("What if I can't make a shift?").click();
  await expect(
    question.getByText(/Cancelling within \d+ hours of the start/),
  ).toBeVisible();
  await expectAccessible(page);
});

test("sign-up links to the collection notice", async ({ page }) => {
  await page.goto("/login?as=worker");
  await page.getByRole("link", { name: "collection notice" }).click();
  await expect(page).toHaveURL(/\/privacy#collection-notice$/);
  await expect(
    page.getByRole("heading", { name: "Collection notice" }),
  ).toBeVisible();
});

test("pages can't be framed by other sites, and only we use the camera or location", async ({
  request,
}) => {
  for (const path of ["/", "/login?as=worker", "/worker"]) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.headers()).toMatchObject({
      "x-frame-options": "DENY",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      "permissions-policy": "camera=(self), microphone=(), geolocation=(self)",
    });
  }
});
