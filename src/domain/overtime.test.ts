import { describe, expect, it } from "vitest";

import {
  NO_PRIOR_HOURS,
  overtimeFromOtherShifts,
  overtimeFromOtherShiftsMinutes,
  priorHours,
  weekStart,
  workedMinutes,
  type BookedHours,
} from "./overtime";

const DAY = 456; // 7.6 hours
const limits = { dailyMinutes: DAY, weeklyMinutes: 38 * 60 };

/** Wednesday 4 November 2026, and other days that week. */
const booked = (
  shiftId: string,
  day: string,
  hours: number,
  bookedAt = "2026-11-01T00:00:00Z",
  dailyLimitMinutes = DAY,
): BookedHours => ({
  shiftId,
  bookedAt,
  day,
  minutes: hours * 60,
  dailyLimitMinutes,
});

describe("weekStart", () => {
  it("is the Monday of the date's week", () => {
    expect(weekStart("2026-11-04")).toBe("2026-11-02"); // Wednesday
    expect(weekStart("2026-11-02")).toBe("2026-11-02"); // Monday
    expect(weekStart("2026-11-08")).toBe("2026-11-02"); // Sunday
    expect(weekStart("2026-11-09")).toBe("2026-11-09");
  });
});

describe("workedMinutes", () => {
  it("is the shift less its unpaid break, never below zero", () => {
    expect(
      workedMinutes(
        new Date("2026-11-04T07:00:00+11:00"),
        new Date("2026-11-04T15:30:00+11:00"),
        30,
      ),
    ).toBe(480);
    expect(
      workedMinutes(
        new Date("2026-11-04T07:00:00+11:00"),
        new Date("2026-11-04T07:10:00+11:00"),
        30,
      ),
    ).toBe(0);
  });
});

describe("priorHours", () => {
  it("counts the worker's other hours that day and week, a day at most up to its limit", () => {
    const prior = priorHours(
      { shiftId: "new", bookedAt: null, day: "2026-11-04" },
      [
        booked("a", "2026-11-04", 6),
        booked("b", "2026-11-02", 10), // Monday, 2.4 h past the limit
        booked("c", "2026-11-09", 8), // next week
      ],
      DAY,
    );
    expect(prior).toEqual({ dayMinutes: 360, weekOrdinaryMinutes: 360 + DAY });
  });

  it("only counts shifts booked before this one", () => {
    const target = {
      shiftId: "mine",
      bookedAt: "2026-11-01T10:00:00Z",
      day: "2026-11-04",
    };
    const prior = priorHours(
      target,
      [
        booked("earlier", "2026-11-04", 6, "2026-11-01T09:00:00Z"),
        booked("later", "2026-11-04", 4, "2026-11-01T11:00:00Z"),
        booked("mine", "2026-11-04", 4, target.bookedAt),
      ],
      DAY,
    );
    expect(prior.dayMinutes).toBe(360);
  });

  it("breaks a tie in booking time by shift, so two bookings never both count first", () => {
    const at = "2026-11-01T09:00:00Z";
    const bookings = [
      booked("a", "2026-11-04", 6, at),
      booked("b", "2026-11-04", 4, at),
    ];
    const forA = priorHours(
      { shiftId: "a", bookedAt: at, day: "2026-11-04" },
      bookings,
      DAY,
    );
    const forB = priorHours(
      { shiftId: "b", bookedAt: at, day: "2026-11-04" },
      bookings,
      DAY,
    );
    expect([forA.dayMinutes, forB.dayMinutes]).toEqual([0, 360]);
  });
});

describe("overtimeFromOtherShifts", () => {
  const wednesday = (minutes: number) => ({ day: "2026-11-04", minutes });

  it("is false with no other hours, even for a shift long enough for overtime of its own", () => {
    expect(overtimeFromOtherShifts(wednesday(600), [], limits)).toBe(false);
  });

  it("is true when the day's hours pass the daily limit", () => {
    const six = [booked("a", "2026-11-04", 6)];
    expect(overtimeFromOtherShifts(wednesday(240), six, limits)).toBe(true); // 10 h
    expect(overtimeFromOtherShifts(wednesday(96), six, limits)).toBe(false); // exactly 7.6 h
  });

  it("is true when the week's ordinary hours pass the weekly limit", () => {
    // Four full days already: 30.4 ordinary hours, so a fifth makes 38.
    const four = ["2026-11-02", "2026-11-03", "2026-11-05", "2026-11-06"].map(
      (day, i) => booked(`d${i}`, day, DAY / 60),
    );
    expect(overtimeFromOtherShifts(wednesday(DAY), four, limits)).toBe(false);
    // Hours past the daily limit are overtime already, not counted twice.
    expect(overtimeFromOtherShifts(wednesday(8 * 60), four, limits)).toBe(
      false,
    );
    // Five full days: a sixth day's shift is past the weekly limit.
    const five = [...four, booked("d4", "2026-11-07", DAY / 60)];
    expect(overtimeFromOtherShifts(wednesday(4 * 60), five, limits)).toBe(true);
    // Other weeks don't count.
    expect(
      overtimeFromOtherShifts(
        wednesday(4 * 60),
        five.map((b) => ({ ...b, day: "2026-11-10" })),
        limits,
      ),
    ).toBe(false);
  });

  it("counts each earlier day towards the week up to its own limit, never less than this shift's", () => {
    // Monday to Thursday, 8 hours a day on rates with an 8-hour day: 32
    // ordinary hours, so a 7.6-hour Friday on a 7.6-hour day passes 38.
    const labouring = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"];
    const friday = { day: "2026-11-06", minutes: DAY };
    expect(
      overtimeFromOtherShifts(
        friday,
        labouring.map((day, i) => booked(`l${i}`, day, 8, undefined, 480)),
        limits,
      ),
    ).toBe(true);
    // Four 7.6-hour days and a 7.6-hour Friday make 38, whatever Friday's limit.
    expect(
      overtimeFromOtherShifts(
        { ...friday, minutes: 456 },
        labouring.map((day, i) => booked(`c${i}`, day, 7.6)),
        { ...limits, dailyMinutes: 480 },
      ),
    ).toBe(false);
  });
});

describe("overtimeFromOtherShiftsMinutes", () => {
  it("counts the minutes past the daily limit that the other hours cause", () => {
    expect(
      overtimeFromOtherShiftsMinutes(
        { dayMinutes: 360, weekOrdinaryMinutes: 360 },
        240,
        limits,
      ),
    ).toEqual({ minutes: 144, reason: "day" });
  });

  it("leaves out overtime the shift has on its own", () => {
    // 10 hours alone is 2.4 hours over; an hour before makes it 3.4.
    expect(
      overtimeFromOtherShiftsMinutes(
        { dayMinutes: 60, weekOrdinaryMinutes: 60 },
        600,
        limits,
      ),
    ).toEqual({ minutes: 60, reason: "day" });
  });

  it("counts the minutes past the weekly limit", () => {
    expect(
      overtimeFromOtherShiftsMinutes(
        { dayMinutes: 0, weekOrdinaryMinutes: 2200 },
        240,
        limits,
      ),
    ).toEqual({ minutes: 160, reason: "week" });
  });

  it("is none with no other hours", () => {
    expect(overtimeFromOtherShiftsMinutes(NO_PRIOR_HOURS, 600, limits)).toEqual(
      { minutes: 0, reason: "day" },
    );
  });
});
