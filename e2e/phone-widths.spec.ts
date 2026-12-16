import { expect, test } from "@playwright/test";

import {
  bookTestWorker,
  createPendingBusiness,
  pageLoaded,
  postTestJob,
  releaseTestJob,
  serviceClient,
  signInAsDemo,
} from "./helpers";

// The main worker screens on phones from 320 pixels wide and on a tablet
// (Codex's widths, Audit 04), with a long name, business name and address:
// nothing scrolls sideways, and at the end of a page the bottom tabs cover
// nothing.
test.skip(({ isMobile }) => !isMobile, "It sets its own widths");

let putBack = async () => {};
test.afterEach(async () => {
  await putBack();
  putBack = async () => {};
});

test("the main worker screens fit phones from 320 pixels wide (Audit 04)", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const service = serviceClient();
  // A business with a long name and address, and a shift there for Ethan.
  const { businessId, name } = await createPendingBusiness();
  const business = `${name} Emergency Property Recovery and Restoration Services`;
  const site = "Riverside Commercial Estate, Building C";
  await service
    .from("businesses")
    .update({ trading_name: business, status: "approved" })
    .eq("id", businessId);
  await service
    .from("sites")
    .update({
      name: site,
      address_line1:
        "Unit 1204, Level 12, 1234-1240 Parramatta Road (corner of Great Western Highway)",
    })
    .eq("business_id", businessId);
  const { jobId, shiftId } = await postTestJob({
    business,
    site,
    category: "Restoration technician",
    fillMode: "pick",
  });
  const { workerId } = await bookTestWorker(shiftId, "Ethan Murphy");
  const { data: ethan } = await service
    .from("workers")
    .select("preferred_name, timesheets(id)")
    .eq("id", workerId)
    .single();
  putBack = async () => {
    await service
      .from("workers")
      .update({ preferred_name: ethan!.preferred_name })
      .eq("id", workerId);
    await releaseTestJob(jobId);
  };
  await service
    .from("workers")
    .update({ preferred_name: "Maximiliano-Alessandro" })
    .eq("id", workerId);

  await signInAsDemo(page, "Ethan Murphy");
  const paths = [
    "/worker",
    "/worker/shifts",
    "/worker/my-shifts",
    `/worker/shifts/${jobId}`,
    "/worker/timesheets",
    ...ethan!.timesheets.slice(0, 1).map((t) => `/worker/timesheets/${t.id}`),
    "/worker/profile",
    "/worker/availability",
    "/worker/notifications",
    "/worker/settings",
  ];
  for (const width of [320, 375, 390, 430, 768]) {
    await page.setViewportSize({ width, height: 740 });
    for (const path of paths) {
      await page.goto(path);
      await pageLoaded(page);
      const { sideways, covered } = await page.evaluate(() => {
        const doc = document.documentElement;
        window.scrollTo(0, doc.scrollHeight);
        const tabs = [
          ...document.querySelectorAll('nav[aria-label="Main"]'),
        ].find(
          (nav) =>
            getComputedStyle(nav).position === "fixed" &&
            nav.getClientRects().length > 0,
        );
        const top = tabs?.getBoundingClientRect().top ?? Infinity;
        const controls = document.querySelectorAll(
          "main a, main button, main input, main select, main textarea",
        );
        return {
          sideways: doc.scrollWidth - doc.clientWidth,
          covered: [...controls]
            .filter((control) => {
              const box = control.getBoundingClientRect();
              return box.height > 0 && box.bottom > top + 1;
            })
            .map((control) => control.textContent?.trim() || control.tagName),
        };
      });
      expect(sideways, `${path} scrolls sideways at ${width} pixels`).toBe(0);
      expect(covered, `The tabs cover ${path} at ${width} pixels`).toEqual([]);
    }
  }
});
