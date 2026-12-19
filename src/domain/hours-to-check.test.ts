import { describe, expect, it } from "vitest";

import { hoursMarks } from "./hours-to-check";

const SHIFT = {
  starts_at: "2026-12-14T20:00:00Z",
  ends_at: "2026-12-15T04:00:00Z",
};

const CLOCKED = {
  status: "approved",
  start_at: SHIFT.starts_at,
  finish_at: SHIFT.ends_at,
  recorded_start: "2026-12-14T19:55:00Z",
  recorded_finish: "2026-12-15T04:02:00Z",
  adjusted_at: null,
  resolved_at: null,
};

describe("hoursMarks", () => {
  it("leaves hours clocked in and out on time alone", () => {
    expect(hoursMarks(CLOCKED, SHIFT)).toEqual([]);
  });

  it("allows up to an hour either side of the roster", () => {
    expect(
      hoursMarks(
        {
          ...CLOCKED,
          start_at: "2026-12-14T21:00:00Z",
          finish_at: "2026-12-15T03:00:00Z",
        },
        SHIFT,
      ),
    ).toEqual([]);
  });

  it("marks a missed clock-out", () => {
    expect(hoursMarks({ ...CLOCKED, recorded_finish: null }, SHIFT)).toEqual([
      "No clock-out",
    ]);
  });

  it("marks hours the business typed in, with or without a clock-in", () => {
    const typed = { ...CLOCKED, adjusted_at: "2026-12-15T05:00:00Z" };
    expect(hoursMarks(typed, SHIFT)).toEqual(["Typed in by hand"]);
    expect(
      hoursMarks(
        { ...typed, recorded_start: null, recorded_finish: null },
        SHIFT,
      ),
    ).toEqual(["Typed in by hand"]);
  });

  it("marks a start or finish more than an hour off the roster", () => {
    expect(
      hoursMarks({ ...CLOCKED, start_at: "2026-12-14T21:01:00Z" }, SHIFT),
    ).toEqual(["Started more than an hour late"]);
    expect(
      hoursMarks(
        {
          ...CLOCKED,
          start_at: "2026-12-14T18:59:00Z",
          adjusted_at: "2026-12-15T05:00:00Z",
        },
        SHIFT,
      ),
    ).toEqual(["Typed in by hand", "Started more than an hour early"]);
    expect(
      hoursMarks({ ...CLOCKED, finish_at: "2026-12-15T02:59:00Z" }, SHIFT),
    ).toEqual(["Finished more than an hour early"]);
  });

  it("marks a clock-out long after the shift, as on an old booking", () => {
    expect(
      hoursMarks(
        {
          ...CLOCKED,
          finish_at: "2026-12-15T14:00:00Z",
          recorded_finish: "2026-12-15T13:59:30Z",
        },
        SHIFT,
      ),
    ).toEqual(["Finished more than an hour late"]);
  });

  it("marks a query our team settled, so both sides can be asked if they heard", () => {
    const settled = {
      ...CLOCKED,
      finish_at: "2026-12-15T02:30:00Z",
      adjusted_at: "2026-12-15T05:00:00Z",
      resolved_at: "2026-12-16T01:00:00Z",
    };
    expect(hoursMarks(settled, SHIFT)).toEqual([
      "Typed in by hand",
      "Finished more than an hour early",
      "Settled by our team",
    ]);
    expect(hoursMarks({ ...settled, status: "rejected" }, SHIFT)).toEqual([
      "Settled by our team: not paid",
    ]);
  });
});
