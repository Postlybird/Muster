import { fromZonedTime } from "date-fns-tz";
import { describe, expect, it } from "vitest";

import {
  emptyMinutes,
  NO_PRIOR_HOURS,
  type CostRules,
  type HoursRules,
} from "./pay";
import {
  costTimesheet,
  enteredHours,
  isLateArrival,
  isPayable,
  timesheetTally,
  workedMinutes,
} from "./timesheets";

const SYDNEY = "Australia/Sydney";

function sydney(local: string): Date {
  return fromZonedTime(`${local}:00`, SYDNEY);
}

const hoursRules: HoursRules = {
  timeZone: SYDNEY,
  publicHolidays: new Set(),
  overtimeAfterMinutes: 456,
  night: { start: "19:00", end: "06:00" },
};

const costRules: CostRules = {
  card: {
    baseRateCents: 3000,
    multipliers: {
      ordinary: 1.25,
      saturday: 1.5,
      sunday: 1.75,
      public_holiday: 2.5,
      overtime: 1.75,
      night: 1.5,
    },
  },
  billRule: { method: "markup", marginPct: 20 },
  onCostPct: 20,
  minEngagementMinutes: 180,
  urgent: null,
  gstPct: 10,
};

describe("timesheet hours", () => {
  it("counts start to finish less the break, a part minute as a whole one", () => {
    // 20:02:37 to 04:30:10 is paid 20:02 to 04:31: 8 hours 29 minutes.
    expect(
      workedMinutes({
        start: new Date("2026-11-04T20:02:37Z"),
        finish: new Date("2026-11-05T04:30:10Z"),
        breakMinutes: 30,
      }),
    ).toBe(479);
    expect(
      workedMinutes({
        start: sydney("2026-11-04T07:00"),
        finish: sydney("2026-11-04T15:30"),
        breakMinutes: 30,
      }),
    ).toBe(480);
  });

  it("pays from the start's minute to the finish's, covering the time clocked (owner, 16/12/2026)", () => {
    const seven = sydney("2026-11-04T07:00").getTime();
    const hours = (startSeconds: number, finishSeconds: number) =>
      workedMinutes({
        start: new Date(seven + startSeconds * 1000),
        finish: new Date(seven + 8 * 3_600_000 + finishSeconds * 1000),
        breakMinutes: 0,
      });
    expect(hours(29, 31)).toBe(481); // 7:00:29 to 3:00:31, paid 7:00 to 3:01
    // 2 seconds short of 8 hours, but the clock-out is after 3:00, so it's
    // paid to 3:01: the finish is never before the clock-out (Codex re-check).
    expect(hours(31, 29)).toBe(481);
    expect(hours(0, 0)).toBe(480);
  });

  it("never counts below nothing", () => {
    const at = sydney("2026-11-04T07:00");
    expect(workedMinutes({ start: at, finish: at, breakMinutes: 0 })).toBe(0);
    expect(
      workedMinutes({
        start: at,
        finish: sydney("2026-11-04T07:10"),
        breakMinutes: 30,
      }),
    ).toBe(0);
  });

  it("splits the hours by rate type, and adds them to the worker's day and week", () => {
    expect(
      timesheetTally(
        {
          start: sydney("2026-11-04T07:00"),
          finish: sydney("2026-11-04T15:30"),
          breakMinutes: 30,
        },
        hoursRules,
      ),
    ).toEqual({
      minutes: { ...emptyMinutes(), ordinary: 456, overtime: 24 },
      after: {
        dayOrdinaryMinutes: 456,
        dayOvertimeMinutes: 24,
        saturdayMinutes: 0,
        weekOrdinaryMinutes: 456,
      },
    });
  });

  it("has no hours when they clocked in and straight out", () => {
    const at = sydney("2026-11-04T07:00");
    expect(
      timesheetTally({ start: at, finish: at, breakMinutes: 0 }, hoursRules),
    ).toEqual({ minutes: emptyMinutes(), after: NO_PRIOR_HOURS });
  });
});

describe("costing a timesheet", () => {
  it("pays and bills the hours with the booking's rates", () => {
    const { minutes, cost } = costTimesheet(
      {
        start: sydney("2026-11-04T07:00"),
        finish: sydney("2026-11-04T11:00"),
        breakMinutes: 0,
      },
      hoursRules,
      costRules,
    );
    expect(minutes.ordinary).toBe(240);
    // $37.50 an hour for 4 hours.
    expect(cost.payCents).toBe(15_000);
    expect(cost.paidMinutes).toBe(240);
  });

  it("tops short hours up to the minimum engagement", () => {
    const { cost } = costTimesheet(
      {
        start: sydney("2026-11-04T07:00"),
        finish: sydney("2026-11-04T08:00"),
        breakMinutes: 0,
      },
      hoursRules,
      costRules,
    );
    expect(cost.workedMinutes).toBe(60);
    expect(cost.paidMinutes).toBe(180);
    expect(cost.payCents).toBe(11_250);
  });
});

describe("allowances and earlier hours", () => {
  it("pays the meal allowance on more than 2 hours of overtime, at whatever rate (owner, 16/12/2026)", () => {
    // A cleaning card: on a Sunday, overtime is paid at the Sunday rate.
    const withMeal: CostRules = {
      ...costRules,
      card: {
        baseRateCents: 2748,
        multipliers: {
          ordinary: 1.25,
          saturday: 1.75,
          sunday: 2.25,
          public_holiday: 2.75,
          overtime: 1.75,
          overtime_after: 2.25,
          night: 1.25,
        },
        award: {
          overtimeAfterMinutes: 456,
          tierMinutes: 120,
          saturdayLaterFrom: null,
          ordinaryHours: null,
          earlyLate: null,
          nightShiftFinishesBy: null,
        },
      },
      allowances: [
        {
          name: "Meal allowance",
          when: "overtime",
          afterMinutes: 120,
          payCents: 1753,
          billCents: 2300,
        },
      ],
    };
    const meals = (finish: string) =>
      costTimesheet(
        {
          start: sydney(`${finish.slice(0, 10)}T07:00`),
          finish: sydney(finish),
          breakMinutes: 30,
        },
        hoursRules,
        withMeal,
      ).cost.allowances?.map((a) => a.name);
    // Wednesday: 10 hours worked, 2.4 of them overtime, booked or not.
    expect(meals("2026-11-04T17:30")).toEqual(["Meal allowance"]);
    // Exactly 2 hours of overtime: not more than 2.
    expect(meals("2026-11-04T17:06")).toEqual([]);
    // Sunday: the same hours, all paid at the Sunday rate.
    expect(meals("2026-11-08T17:30")).toEqual(["Meal allowance"]);
    // Earlier hours that day can put the shift into overtime.
    const earlier = {
      dayOrdinaryMinutes: 360,
      dayOvertimeMinutes: 0,
      saturdayMinutes: 0,
      weekOrdinaryMinutes: 360,
    };
    expect(
      costTimesheet(
        {
          start: sydney("2026-11-04T13:00"),
          finish: sydney("2026-11-04T17:00"),
          breakMinutes: 0,
        },
        hoursRules,
        withMeal,
        { own: earlier, asThisShift: earlier, paidToday: [] },
      ).cost.allowances?.map((a) => a.name),
    ).toEqual(["Meal allowance"]);
  });

  it("pays a once-a-day allowance only when no earlier-booked shift that day carries it (owner, 14/11/2026)", () => {
    const withFares: CostRules = {
      ...costRules,
      allowances: [
        {
          name: "Fares and travel allowance",
          when: "each_day",
          afterMinutes: 0,
          payCents: 2241,
          billCents: 2947,
        },
      ],
    };
    const afternoon = {
      start: sydney("2026-11-04T12:00"),
      finish: sydney("2026-11-04T16:00"),
      breakMinutes: 0,
    };
    const first = costTimesheet(afternoon, hoursRules, withFares);
    expect(first.cost.allowances?.map((a) => a.name)).toEqual([
      "Fares and travel allowance",
    ]);
    const earlier = {
      dayOrdinaryMinutes: 240,
      dayOvertimeMinutes: 0,
      saturdayMinutes: 0,
      weekOrdinaryMinutes: 240,
    };
    const second = costTimesheet(afternoon, hoursRules, withFares, {
      own: earlier,
      asThisShift: earlier,
      paidToday: ["Fares and travel allowance"],
    });
    expect(second.cost.allowances).toEqual([]);
    // An earlier shift without the allowance doesn't stop it.
    const afterOther = costTimesheet(afternoon, hoursRules, withFares, {
      own: earlier,
      asThisShift: earlier,
      paidToday: [],
    });
    expect(afterOther.cost.allowances?.map((a) => a.name)).toEqual([
      "Fares and travel allowance",
    ]);
  });

  it("pays the higher of the two ways earlier hours are read (owner, 15/12/2026)", () => {
    const afternoon = {
      start: sydney("2026-11-04T13:00"),
      finish: sydney("2026-11-04T17:00"),
      breakMinutes: 0,
    };
    // Read one way the day's 6 earlier hours leave 1.6 ordinary hours; the
    // other way they've used up the day, so all 4 hours are overtime.
    const lower = {
      dayOrdinaryMinutes: 360,
      dayOvertimeMinutes: 0,
      saturdayMinutes: 0,
      weekOrdinaryMinutes: 360,
    };
    const higher = {
      ...lower,
      dayOrdinaryMinutes: 456,
      weekOrdinaryMinutes: 456,
    };
    for (const [own, asThisShift] of [
      [lower, higher],
      [higher, lower],
    ]) {
      const { minutes, before } = costTimesheet(
        afternoon,
        hoursRules,
        costRules,
        {
          own: own!,
          asThisShift: asThisShift!,
          paidToday: [],
        },
      );
      expect(before).toBe(higher);
      expect(minutes.overtime).toBe(240);
    }
    // A tie goes to each shift on its own rates.
    const tied = { ...lower };
    expect(
      costTimesheet(afternoon, hoursRules, costRules, {
        own: lower,
        asThisShift: tied,
        paidToday: [],
      }).before,
    ).toBe(lower);
  });
});

describe("late arrivals", () => {
  const start = sydney("2026-11-04T07:00");
  it("allows the grace period", () => {
    expect(isLateArrival(sydney("2026-11-04T07:05"), start, 5)).toBe(false);
  });
  it("counts anything after it as late", () => {
    expect(isLateArrival(sydney("2026-11-04T07:06"), start, 5)).toBe(true);
  });
  it("never counts an early start", () => {
    expect(isLateArrival(sydney("2026-11-04T06:45"), start, 0)).toBe(false);
  });
});

describe("payable timesheets", () => {
  it("pays approved hours, however they were approved", () => {
    expect(isPayable("approved")).toBe(true);
    expect(isPayable("auto_approved")).toBe(true);
    expect(isPayable("adjusted")).toBe(true);
  });
  it("waits on anything still being decided, and never pays rejected hours", () => {
    expect(isPayable("submitted")).toBe(false);
    expect(isPayable("disputed")).toBe(false);
    expect(isPayable("rejected")).toBe(false);
  });
});

describe("hours typed on a form", () => {
  it("reads the times on the shift's day", () => {
    expect(
      enteredHours(
        {
          rosteredStart: sydney("2026-11-04T07:00"),
          start: "07:00",
          finish: "15:30",
          breakMinutes: 30,
        },
        SYDNEY,
      ),
    ).toEqual({
      start: sydney("2026-11-04T07:00"),
      finish: sydney("2026-11-04T15:30"),
      breakMinutes: 30,
    });
  });

  it("takes a finish before the start as the next morning", () => {
    expect(
      enteredHours(
        {
          rosteredStart: sydney("2026-11-06T22:00"),
          start: "22:00",
          finish: "06:00",
          breakMinutes: 0,
        },
        SYDNEY,
      ),
    ).toEqual({
      start: sydney("2026-11-06T22:00"),
      finish: sydney("2026-11-07T06:00"),
      breakMinutes: 0,
    });
  });

  it("reads a start after midnight on a night shift as the next morning", () => {
    // Rostered 10 pm Friday; they started at 12:30 am (Codex audit 02).
    expect(
      enteredHours(
        {
          rosteredStart: sydney("2026-11-06T22:00"),
          start: "00:30",
          finish: "06:00",
          breakMinutes: 0,
        },
        SYDNEY,
      ),
    ).toEqual({
      start: sydney("2026-11-07T00:30"),
      finish: sydney("2026-11-07T06:00"),
      breakMinutes: 0,
    });
  });

  it("reads a start before midnight on a shift rostered just after it as the night before", () => {
    expect(
      enteredHours(
        {
          rosteredStart: sydney("2026-11-07T00:30"),
          start: "23:45",
          finish: "06:00",
          breakMinutes: 0,
        },
        SYDNEY,
      ),
    ).toEqual({
      start: sydney("2026-11-06T23:45"),
      finish: sydney("2026-11-07T06:00"),
      breakMinutes: 0,
    });
  });

  it("handles the night the clocks go back", () => {
    // Daylight saving ends at 3:00 am on Sunday 4 April 2027: this night
    // is an hour longer than it looks.
    const result = enteredHours(
      {
        rosteredStart: sydney("2027-04-03T22:00"),
        start: "22:00",
        finish: "06:00",
        breakMinutes: 0,
      },
      SYDNEY,
    );
    expect("start" in result && workedMinutes(result)).toBe(9 * 60);
  });

  it("refuses a break as long as the hours", () => {
    expect(
      enteredHours(
        {
          rosteredStart: sydney("2026-11-04T07:00"),
          start: "07:00",
          finish: "07:30",
          breakMinutes: 30,
        },
        SYDNEY,
      ),
    ).toEqual({ problem: "The break must be shorter than the time worked." });
  });

  it("refuses times that aren't times", () => {
    expect(
      enteredHours(
        {
          rosteredStart: sydney("2026-11-04T07:00"),
          start: "7am",
          finish: "15:30",
          breakMinutes: 0,
        },
        SYDNEY,
      ),
    ).toEqual({ problem: "Enter the start and finish times." });
  });
});
