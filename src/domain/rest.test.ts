import { describe, expect, it } from "vitest";

import { minutesOff, shortRests, tooClose } from "./rest";

const span = (start: string, end: string) => ({
  start: new Date(start),
  end: new Date(end),
});

describe("rest between shifts (owner, 16/12/2026)", () => {
  const evening = span("2026-11-04T07:00:00Z", "2026-11-04T12:00:00Z");

  it("counts the minutes off between two shifts, whichever is first", () => {
    const nextMorning = span("2026-11-04T20:00:00Z", "2026-11-05T04:00:00Z");
    expect(minutesOff(evening, nextMorning)).toBe(480);
    expect(minutesOff(nextMorning, evening)).toBe(480);
    // Overlapping by an hour.
    expect(
      minutesOff(evening, span("2026-11-04T11:00:00Z", "2026-11-04T15:00:00Z")),
    ).toBe(-60);
  });

  it("finds the other shifts that leave less than the rest", () => {
    const eightHoursLater = {
      id: "a",
      ...span("2026-11-04T20:00:00Z", "2026-11-05T04:00:00Z"),
    };
    const tenHoursLater = {
      id: "b",
      ...span("2026-11-04T22:00:00Z", "2026-11-05T04:00:00Z"),
    };
    expect(tooClose(evening, [eightHoursLater, tenHoursLater], 600)).toEqual([
      eightHoursLater,
    ]);
    // No rest set: nothing is too close.
    expect(tooClose(evening, [eightHoursLater], 0)).toEqual([]);
  });

  it("finds hours worked that left less than the rest, once for each later shift", () => {
    const booking = (assignmentId: string, start: string, end: string) => ({
      assignmentId,
      ...span(start, end),
    });
    // Rostered to 11 pm, worked to half past: 8.5 hours before the next
    // morning's shift. The one after that is a day later.
    const late = booking(
      "late",
      "2026-11-04T07:00:00Z",
      "2026-11-04T12:30:00Z",
    );
    const morning = booking(
      "morning",
      "2026-11-04T21:00:00Z",
      "2026-11-05T05:00:00Z",
    );
    const nextDay = booking(
      "next",
      "2026-11-06T21:00:00Z",
      "2026-11-07T05:00:00Z",
    );
    const all = [late, morning, nextDay];
    const found = shortRests([late], all, 600);
    expect(found).toEqual([{ earlier: late, later: morning, minutesOff: 510 }]);
    // Costing both finds it once.
    expect(shortRests([late, morning], all, 600)).toEqual(found);
    expect(shortRests([nextDay], all, 600)).toEqual([]);
    expect(shortRests([late], all, 0)).toEqual([]);
  });
});
