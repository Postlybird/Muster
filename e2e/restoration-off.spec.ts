import { expect, test, type Page } from "@playwright/test";

import { serviceClient } from "./helpers";

// Pausing restoration as "Pausing a kind of work" in docs/launch.md says:
// its work types are switched off. The website then leaves it out, with no
// broken links, and the same goes if its industry is switched off as well
// (Codex, finding 80).
// The switches are for the whole site, so restoration is put back after each
// test; browser tests run one at a time (playwright.config.ts).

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

/** The home page's boxes, one for each kind of work people can book. */
async function expectBoxes(page: Page, labels: string[]) {
  await page.goto("/");
  await expect(
    page.getByRole("tablist", { name: "Kinds of work" }).getByRole("tab"),
  ).toHaveText(labels);
}

const others = ["Building sites", "Cleaning", "Removals"];

test("while restoration's work is switched off, the home page and the questions leave it out", async ({
  page,
}) => {
  await offerRestoration({ workTypes: false, industry: true });
  await expectBoxes(page, others);
  await expect(page.getByRole("main")).not.toContainText(/restoration/i);
  // Call-outs aren't only for restoration, so they stay.
  await expect(
    page.getByRole("heading", { name: /Post a call-out/ }),
  ).toBeVisible();

  await page.goto("/faq");
  await expect(page.getByText("What does it cost?")).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText(/restoration|IICRC/i);
});

test("with restoration taken off the website, no link is broken, and it's first again once it's back", async ({
  page,
}) => {
  await offerRestoration({ workTypes: false, industry: false });
  await expectBoxes(page, others);
  const links = new Set(
    await page
      .locator('a[href^="/"]')
      .evaluateAll((all) => all.map((link) => link.getAttribute("href")!)),
  );
  for (const link of links)
    expect((await page.request.get(link)).status(), link).toBe(200);

  await offerRestoration({ workTypes: true, industry: true });
  await expectBoxes(page, ["Emergency response & restoration", ...others]);
});
