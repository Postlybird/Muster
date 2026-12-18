import { describe, expect, it } from "vitest";

import { weekStart } from "@/domain/overtime";

import { startDaysWithin } from "./timesheet-costing";

describe("startDaysWithin", () => {
  it("reaches the week before and after for a Sunday-night shift (Codex pre-pilot re-check)", () => {
    // Sunday 27/12/2026, 11:30 pm to 3:30 am in Sydney (daylight time).
    const days = startDaysWithin(
      {
        starts_at: "2026-12-27T12:30:00.000Z",
        ends_at: "2026-12-27T16:30:00.000Z",
      },
      "Australia/Sydney",
    );
    expect(days).toEqual(["2026-12-27", "2026-12-28"]);
    expect(days.map(weekStart)).toEqual(["2026-12-21", "2026-12-28"]);
  });

  it("reaches back to the day before for a shift starting in the small hours", () => {
    // Monday 28/12/2026, 2 am to 6 am: a start can be put at 10 pm Sunday.
    expect(
      startDaysWithin(
        {
          starts_at: "2026-12-27T15:00:00.000Z",
          ends_at: "2026-12-27T19:00:00.000Z",
        },
        "Australia/Sydney",
      ),
    ).toEqual(["2026-12-27", "2026-12-28"]);
  });

  it("stays on the day for a daytime shift, in the site's time zone", () => {
    // Wednesday 6/1/2027, 9 am to 5 pm in Perth.
    expect(
      startDaysWithin(
        {
          starts_at: "2027-01-06T01:00:00.000Z",
          ends_at: "2027-01-06T09:00:00.000Z",
        },
        "Australia/Perth",
      ),
    ).toEqual(["2027-01-06", "2027-01-06"]);
  });
});
