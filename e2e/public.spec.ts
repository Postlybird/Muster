import { expect, test } from "@playwright/test";

import { expectAccessible } from "./helpers";

test("the home page says what we do, and leads with emergency response and restoration", async ({
  page,
}) => {
  await page.goto("/");
  const main = page.getByRole("main");

  // The first screen: what we are, our speciality, and both ways in.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Labour hire in Sydney You get the crew. We do the payroll.",
  );
  const hero = page.getByRole("region", { name: /You get the crew/ });
  await expect(hero).toContainText("emergency response and restoration labour");
  await expect(hero.getByRole("link", { name: "Hire staff" })).toBeInViewport();
  await expect(hero.getByRole("link", { name: "Find work" })).toBeInViewport();

  // Our speciality comes first (owner, 23/12/2026), with call-outs for
  // urgent jobs, then the other work people can book today.
  const restoration = page.getByRole("region", {
    name: "Labour for emergency response and restoration",
  });
  for (const damage of [
    "Water and flood",
    "Fire and smoke",
    "Storm damage",
    "Mould",
  ])
    await expect(
      restoration.getByRole("term").filter({ hasText: damage }),
    ).toBeVisible();
  await expect(restoration).toContainText("the worker earns 20% more an hour");
  const others = page.getByRole("region", {
    name: "Labour hire for building sites, cleaning and removals",
  });
  await expect(others.getByRole("link")).toHaveText([
    "General labourers",
    "Commercial and builders cleaners",
    "Removalist offsiders",
  ]);
  const restorationTop = (await restoration.boundingBox())!.y;
  expect((await others.boundingBox())!.y).toBeGreaterThan(restorationTop);
  // Work still waiting for its pay rates isn't offered here yet.
  await expect(main).not.toContainText(/forklift|pick-pack|warehouse/i);

  // The workers' pay comes from today's rate cards.
  await expect(
    page.getByRole("region", {
      name: "Casual work in Sydney, paid every week",
    }),
  ).toContainText(/From \$\d+\.\d\d an hour, plus super/);

  // Nothing we can't promise, and no labels on the pictures.
  await expect(main).not.toContainText(
    /example|guarantee|instant|24\/7|in minutes|same.day/i,
  );
  await page
    .getByRole("region", { name: "Questions about labour hire" })
    .getByText("What does it cost?")
    .click();
  await expect(main).toContainText(
    "you see the full price for the hours you need, GST included",
  );
  await expectAccessible(page);
});

test("the footer's links open the home page at the right part", async ({
  page,
}) => {
  await page.goto("/faq");
  const footer = page.getByRole("contentinfo");
  for (const [link, region] of [
    ["How it works", "You run the job. We employ the crew."],
    ["Pay and shifts", "Casual work in Sydney, paid every week"],
  ] as const) {
    await footer.getByRole("link", { name: link }).click();
    await expect(
      page.getByRole("region", { name: region }).getByRole("heading").first(),
    ).toBeInViewport();
  }
  await footer.getByRole("link", { name: "Call-outs" }).click();
  await expect(
    page.getByRole("heading", { name: /Post a call-out/ }),
  ).toBeInViewport();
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
  await expect(page.getByText("Labour hire in Sydney")).toBeVisible();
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
    .getByRole("main")
    .getByRole("link", { name: "More about restoration labour hire" })
    .click();
  await expect(page).toHaveURL(/\/industries\/restoration$/);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Emergency response and restoration labour hire in Sydney",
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
    await expect(workType).toBeVisible();
    await expect(workType).not.toContainText("Needs:");
  }
  await expect(page.getByText("Coming later")).toHaveCount(0);
  // We supply workers to businesses, and people with an emergency at home
  // are told who to call.
  await page.getByText("My own home is damaged. Can you help?").click();
  await expect(page.getByText(/call the NSW SES on 132\s500/)).toBeVisible();
  await expectAccessible(page);

  // Only the industries we focus on are listed, each with a link to its
  // page, and work still waiting for its pay rates is kept apart.
  await page.goto("/industries");
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: "Hospitality" })).toHaveCount(0);
  await main.getByRole("link", { name: "Removalist offsiders" }).click();
  await expect(
    page.getByRole("heading", { level: 3, name: "Removalist offsider" }),
  ).toBeVisible();
  await expect(
    page.getByRole("listitem").filter({
      has: page.getByRole("heading", { name: "Coming later" }),
    }),
  ).toContainText(/Forklift driver.*can't be booked/);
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

test("search engines can read every public page, and the demo stays unlisted", async ({
  request,
}) => {
  const sitemap = await (await request.get("/sitemap.xml")).text();
  const paths = [...sitemap.matchAll(/<loc>(.+?)<\/loc>/g)].map(
    ([, address]) => {
      // The live site's addresses, wherever this copy is served.
      expect(address).toMatch(/^https:\/\/www\.shifta\.com\.au\//);
      return new URL(address!).pathname;
    },
  );
  expect(paths).toContain("/industries/restoration");

  const seen = new Set<string>();
  for (const path of paths) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    // As a search engine first gets it, before any scripts run.
    const html = await response.text();
    const one = (what: RegExp) => {
      const found = [...html.matchAll(what)];
      expect(found, `${path}: ${what}`).toHaveLength(1);
      return found[0]![1] ?? "";
    };
    one(/<h1[\s>]/g);
    const title = one(/<title>(.+?)<\/title>/g);
    expect(title, path).toMatch(/Shifta/);
    const description = one(/<meta name="description" content="(.+?)"/g);
    // Each page has words of its own, short enough to show in full.
    expect(description.length, `${path}: ${description}`).toBeLessThan(170);
    expect(seen, path).not.toContain(title);
    expect(seen, path).not.toContain(description);
    seen.add(title).add(description);
    // Until launch, the demo asks not to be listed (owner, 01/11/2026).
    expect(one(/<meta name="robots" content="(.+?)"/g), path).toBe(
      "noindex, nofollow",
    );
    for (const [image] of html.matchAll(/<img [^>]+>/g))
      expect(image, path).toMatch(/ alt="/);
    for (const [, facts] of html.matchAll(
      /<script type="application\/ld\+json">(.+?)<\/script>/g,
    ))
      expect(() => JSON.parse(facts!), path).not.toThrow();
  }

  // The company's facts on the home page match its footer.
  const home = await (await request.get("/")).text();
  expect(home).toContain('"@type":"Organization"');
  expect(home).toContain('"iso6523Code":"0151:93704151360"');
  expect(home).toContain("ABN <!-- -->93 704 151 360");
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
