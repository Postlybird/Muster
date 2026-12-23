import { expect, test, type Page } from "@playwright/test";

import { serviceClient } from "./helpers";

// Pausing restoration as "Pausing a kind of work" in docs/launch.md says:
// its work types are switched off and, for a long pause, its industry too.
// No link may then lead to a missing page (Codex, finding 80). The switches
// are for the whole site, so restoration is put back after each test; browser
// tests run one at a time (playwright.config.ts).

async function offerRestoration(on: { workTypes: boolean; industry: boolean }) {
  const db = serviceClient();
  for (const { error } of await Promise.all([
    db
      .from("categories")
      .update({ active: on.workTypes })
      .in("code", ["restoration_labourer", "restoration_technician"]),
    db
      .from("industries")
      .update({ active: on.industry })
      .eq("code", "restoration"),
  ]))
    expect(error).toBeNull();
}

test.afterEach(async () => {
  await offerRestoration({ workTypes: true, industry: true });
});

/** The home page's industry links, in order, the header's first. */
async function industryLinks(page: Page) {
  await page.goto("/");
  // Phones and tablets keep the header's links in a menu.
  const menu = page.getByRole("button", { name: "Menu" });
  if (await menu.isVisible()) await menu.click();
  await expect(
    page.getByRole("link", { name: "Industries", exact: true }),
  ).toBeVisible();
  return page
    .locator('a[href^="/industries/"]')
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
}

test("while restoration's work is switched off, the home page leaves it out and its own page says so", async ({
  page,
}) => {
  await offerRestoration({ workTypes: false, industry: true });

  expect((await page.goto("/industries/restoration"))?.status()).toBe(200);
  await expect(
    page
      .getByText("We're not taking bookings for this work at the moment.")
      .first(),
  ).toBeInViewport();

  expect((await industryLinks(page))[0]).not.toBe("/industries/restoration");
  await page.goto("/");
  await expect(page.getByRole("main")).not.toContainText(/restoration/i);
  // Call-outs aren't only for restoration, so they stay.
  await expect(
    page.getByRole("heading", { name: /Post a call-out/ }),
  ).toBeVisible();
});

test("with restoration taken off the website, no link is broken, and it's first again once it's back", async ({
  page,
}) => {
  await offerRestoration({ workTypes: false, industry: false });
  expect((await page.goto("/industries/restoration"))?.status()).toBe(404);

  // The other industries are still there, and every link leads somewhere.
  const others = new Set(await industryLinks(page));
  expect(others.size).toBe(3);
  expect(others).not.toContain("/industries/restoration");
  const links = new Set(
    await page
      .locator('a[href^="/"]')
      .evaluateAll((all) => all.map((link) => link.getAttribute("href")!)),
  );
  for (const link of links)
    expect((await page.request.get(link)).status(), link).toBe(200);
  expect(await (await page.request.get("/sitemap.xml")).text()).not.toContain(
    "/industries/restoration",
  );

  await offerRestoration({ workTypes: true, industry: true });
  expect((await industryLinks(page))[0]).toBe("/industries/restoration");
  await expect(
    page.getByRole("region", {
      name: "Labour for emergency response and restoration",
      includeHidden: true,
    }),
  ).toBeVisible();
});
