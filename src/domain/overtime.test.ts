import { fromZonedTime } from "date-fns-tz";
import { describe, expect, it } from "vitest";

import {
  hoursBefore,
  overtimeFromOtherShifts,
  overtimeNote,
  weekStart,
  type BookedHours,
  type BookedShift,
} from "./overtime";
import type { CostRules, HoursRules, PriorHours } from "./pay";
import type { RateCard } from "./rates";
import { costTimesheet } from "./timesheets";

const DAY = 456; // 7.6 hours
const limits = { dailyMinutes: DAY, weeklyMinutes: 38 * 60 };

const SYDNEY = "Australia/Sydney";

/** A Sydney wall-clock time, e.g. "2026-11-04T07:00". */
function sydney(local: string): Date {
  return fromZonedTime(`${local}:00`, SYDNEY);
}

const hoursRules: HoursRules = {
  timeZone: SYDNEY,
  publicHolidays: new Set(),
  overtimeAfterMinutes: DAY,
  weeklyOvertimeAfterMinutes: 38 * 60,
  night: { start: "19:00", end: "06:00" },
};

/** Cleaning Services Award, level 1 casual: overtime after 7.6 hours. */
const cleaner: RateCard = {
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
    overtimeAfterMinutes: DAY,
    tierMinutes: 120,
    saturdayLaterFrom: null,
    ordinaryHours: null,
    earlyLate: null,
    nightShiftFinishesBy: null,
  },
};

/** Building award, CW1 casual: overtime after 8 hours, or outside 7 am to 6 pm. */
const labourer: RateCard = {
  baseRateCents: 2884,
  multipliers: {
    ordinary: 1.25,
    saturday: 1.75,
    saturday_after: 2.25,
    sunday: 2.25,
    public_holiday: 2.75,
    overtime: 1.75,
    overtime_after: 2.25,
    night: 1.25,
  },
  award: {
    overtimeAfterMinutes: 480,
    tierMinutes: 120,
    saturdayLaterFrom: "12:00",
    ordinaryHours: { from: "07:00", to: "18:00" },
    earlyLate: null,
    nightShiftFinishesBy: null,
  },
};

/** No on-costs or margin, so the charge is the pay. */
const costRules = (card: RateCard): CostRules => ({
  card,
  billRule: { method: "markup", marginPct: 0 },
  onCostPct: 0,
  minEngagementMinutes: 0,
  urgent: null,
  gstPct: 10,
});

/** When a booking was made: hour `n` of 1 November 2026. */
const at = (n: number) => `2026-11-01T${String(n).padStart(2, "0")}:00:00Z`;

/** One of a worker's bookings, from and to Sydney wall-clock times. */
const shift = (
  shiftId: string,
  from: string,
  to: string,
  options: {
    bookedAt?: string;
    card?: RateCard;
    dailyAllowances?: string[];
  } = {},
): BookedShift => ({
  shiftId,
  bookedAt: options.bookedAt ?? at(0),
  day: from.slice(0, 10),
  hours: { start: sydney(from), finish: sydney(to), breakMinutes: 0 },
  rules: hoursRules,
  card: options.card,
  dailyAllowances: options.dailyAllowances ?? [],
});

const tally = (
  dayOrdinaryMinutes: number,
  dayOvertimeMinutes: number,
  weekOrdinaryMinutes: number,
  saturdayMinutes = 0,
): PriorHours => ({
  dayOrdinaryMinutes,
  dayOvertimeMinutes,
  saturdayMinutes,
  weekOrdinaryMinutes,
});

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

describe("hoursBefore", () => {
  const wednesday = { shiftId: "new", bookedAt: null, day: "2026-11-04" };

  it("adds up the worker's hours that day and week, each shift on its own rates and on this one's", () => {
    const earlier = hoursBefore(
      wednesday,
      [
        // Monday, 10 hours labouring: 8 ordinary, then 2 overtime.
        shift("a", "2026-11-02T07:00", "2026-11-02T17:00", { card: labourer }),
        shift("b", "2026-11-04T07:00", "2026-11-04T13:00", { card: cleaner }),
        shift("c", "2026-11-09T07:00", "2026-11-09T15:00"), // next week
      ],
      cleaner,
    );
    expect(earlier.own).toEqual(tally(360, 0, 480 + 360));
    // On cleaning rates Monday's 10 hours are 7.6 ordinary.
    expect(earlier.asThisShift).toEqual(tally(360, 0, DAY + 360));
    expect(earlier.paidToday).toEqual([]);
  });

  it("only counts shifts booked before this one, and never the shift itself", () => {
    const mine = { shiftId: "mine", bookedAt: at(2), day: "2026-11-04" };
    const earlier = hoursBefore(mine, [
      shift("earlier", "2026-11-04T07:00", "2026-11-04T13:00", {
        bookedAt: at(1),
      }),
      shift("later", "2026-11-04T14:00", "2026-11-04T18:00", {
        bookedAt: at(3),
      }),
      shift("mine", "2026-11-04T18:00", "2026-11-04T20:00", {
        bookedAt: at(2),
      }),
    ]);
    expect(earlier.own).toEqual(tally(360, 0, 360));
  });

  it("breaks a tie in booking time by shift, so two bookings never both count first", () => {
    const bookings = [
      shift("a", "2026-11-04T07:00", "2026-11-04T13:00"),
      shift("b", "2026-11-04T14:00", "2026-11-04T18:00"),
    ];
    const before = (shiftId: string) =>
      hoursBefore({ shiftId, bookedAt: at(0), day: "2026-11-04" }, bookings).own
        .dayOrdinaryMinutes;
    expect([before("a"), before("b")]).toEqual([0, 360]);
  });

  it("adds them up in the order they were booked, not the order they're worked", () => {
    // Friday booked first, then Wednesday: Wednesday's hours count after
    // Friday's towards the week.
    const earlier = hoursBefore(
      { shiftId: "new", bookedAt: null, day: "2026-11-06" },
      [
        shift("fri", "2026-11-06T07:00", "2026-11-06T11:00", {
          bookedAt: at(1),
        }),
        shift("wed", "2026-11-04T07:00", "2026-11-04T17:00", {
          bookedAt: at(2),
        }),
      ],
    );
    expect(earlier.own).toEqual(tally(240, 0, 240 + DAY));
  });

  it("carries the day's overtime and Saturday hours to the next shift (Codex audit 02)", () => {
    // Labouring 5 to 10 am: the 2 hours before 7 am are overtime.
    expect(
      hoursBefore(
        wednesday,
        [shift("a", "2026-11-04T05:00", "2026-11-04T10:00")],
        labourer,
      ).asThisShift,
    ).toEqual(tally(180, 120, 180));
    // Saturday 4 to 8 am.
    expect(
      hoursBefore(
        { ...wednesday, day: "2026-11-07" },
        [shift("a", "2026-11-07T04:00", "2026-11-07T08:00")],
        labourer,
      ).asThisShift,
    ).toEqual(tally(240, 0, 240, 240));
  });

  it("counts a Friday night shift's Saturday hours towards that Saturday, whichever was booked first (Codex re-check)", () => {
    // Friday 8 pm to Saturday 2 am: 2 hours on the Saturday.
    const fridayNight = shift("fri", "2026-11-06T20:00", "2026-11-07T02:00", {
      bookedAt: at(1),
    });
    const saturday = { shiftId: "sat", bookedAt: at(2), day: "2026-11-07" };
    expect(
      hoursBefore(saturday, [fridayNight], labourer).asThisShift
        .saturdayMinutes,
    ).toBe(120);
    // Saturday 10 am to 2 pm booked first: 4 hours that the Friday night
    // shift's Saturday hours come after.
    const friday = { shiftId: "fri", bookedAt: at(3), day: "2026-11-06" };
    expect(
      hoursBefore(
        friday,
        [
          shift("sat", "2026-11-07T10:00", "2026-11-07T14:00", {
            bookedAt: at(1),
          }),
        ],
        labourer,
      ).asThisShift,
    ).toEqual(tally(0, 0, 240, 240));
    // Other days have none.
    expect(
      hoursBefore({ ...friday, day: "2026-11-08" }, [fridayNight], labourer)
        .asThisShift.saturdayMinutes,
    ).toBe(0);
  });

  it("names the once-a-day allowances paid with a shift booked earlier that day", () => {
    const fares = "Fares and travel allowance";
    const before = (bookings: BookedShift[]) =>
      hoursBefore({ ...wednesday, bookedAt: at(3) }, bookings).paidToday;
    expect(
      before([
        shift("a", "2026-11-04T07:00", "2026-11-04T10:00", {
          bookedAt: at(1),
          dailyAllowances: [fares],
        }),
        shift("b", "2026-11-04T11:00", "2026-11-04T13:00", {
          bookedAt: at(2),
          dailyAllowances: [fares],
        }),
      ]),
    ).toEqual([fares]);
    // Not by a shift without it, on another day, or booked later.
    expect(
      before([
        shift("a", "2026-11-04T07:00", "2026-11-04T10:00", { bookedAt: at(1) }),
        shift("b", "2026-11-03T07:00", "2026-11-03T10:00", {
          bookedAt: at(1),
          dailyAllowances: [fares],
        }),
        shift("c", "2026-11-04T16:00", "2026-11-04T18:00", {
          bookedAt: at(4),
          dailyAllowances: [fares],
        }),
      ]),
    ).toEqual([]);
  });
});

describe("pay after a worker's earlier hours", () => {
  // Monday to Thursday, 8 hours a day, then Friday (Codex audit 02).
  const week = (card: RateCard) =>
    ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"].map((day, i) =>
      shift(`d${i}`, `${day}T07:00`, `${day}T15:00`, { card }),
    );
  const friday = (card: RateCard, to: string, bookings: BookedShift[]) => {
    const hours = {
      start: sydney("2026-11-06T07:00"),
      finish: sydney(`2026-11-06T${to}`),
      breakMinutes: 0,
    };
    return costTimesheet(
      hours,
      hoursRules,
      costRules(card),
      hoursBefore(
        { shiftId: "fri", bookedAt: null, day: "2026-11-06" },
        bookings,
        card,
      ),
    );
  };

  it("reads earlier shifts on their own rates when that pays more", () => {
    // Four labouring days are 32 ordinary hours; on cleaning rates, 30.4.
    const pay = friday(cleaner, "14:36", week(labourer));
    expect(pay.before).toEqual(tally(0, 0, 1920));
    expect(pay.minutes).toMatchObject({ ordinary: 360, overtime: 96 });
    expect(pay.cost.payCents).toBe(28304);
  });

  it("reads them on this shift's rates when that pays more", () => {
    // Four cleaning days are 30.4 ordinary hours; on labouring rates, 32.
    const pay = friday(labourer, "15:00", week(cleaner));
    expect(pay.before).toEqual(tally(0, 0, 1920));
    expect(pay.minutes).toMatchObject({ ordinary: 360, overtime: 120 });
    expect(pay.cost.payCents).toBe(31724);
  });

  it("pays a Saturday shift after a Friday night shift's 2 Saturday hours at Saturday's later rate (Codex re-check)", () => {
    // Friday 8 pm to Saturday 2 am, then Saturday 10 am to 2 pm (with the
    // rest between shifts set below 10 hours): the first 2 hours of that
    // Saturday are worked by 2 am.
    const pay = costTimesheet(
      {
        start: sydney("2026-11-07T10:00"),
        finish: sydney("2026-11-07T14:00"),
        breakMinutes: 0,
      },
      hoursRules,
      costRules(labourer),
      hoursBefore(
        { shiftId: "sat", bookedAt: null, day: "2026-11-07" },
        [shift("fri", "2026-11-06T20:00", "2026-11-07T02:00")],
        labourer,
      ),
    );
    expect(pay.minutes).toMatchObject({ saturday: 0, saturday_after: 240 });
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

describe("overtimeNote", () => {
  const note = (
    card: RateCard,
    from: string,
    to: string,
    bookings: BookedShift[],
  ) =>
    overtimeNote(
      { start: sydney(from), finish: sydney(to), breakMinutes: 0 },
      hoursRules,
      costRules(card),
      hoursBefore(
        { shiftId: "new", bookedAt: null, day: from.slice(0, 10) },
        bookings,
        card,
      ),
    );

  it("is the overtime the worker's earlier hours that day cause, and what it adds", () => {
    // 6 hours earlier that day, then 1 to 5 pm: 2.4 hours over 7.6.
    expect(
      note(cleaner, "2026-11-04T13:00", "2026-11-04T17:00", [
        shift("a", "2026-11-04T07:00", "2026-11-04T13:00", { card: cleaner }),
      ]),
    ).toEqual({
      minutes: 144,
      reason: "day",
      priorMinutes: 360,
      // 2 hours at 1.75 and 0.4 at 2.25 instead of 1.25.
      extraPayCents: 2748 + 1099,
      extraBillCents: 2748 + 1099,
    });
  });

  it("leaves out overtime the shift has on its own", () => {
    // 10 hours alone is 2.4 hours over; an hour before makes it 3.4.
    expect(
      note(cleaner, "2026-11-04T07:00", "2026-11-04T17:00", [
        shift("a", "2026-11-04T06:00", "2026-11-04T07:00", { card: cleaner }),
      ]),
    ).toMatchObject({ minutes: 60, reason: "day", priorMinutes: 60 });
  });

  it("says when it's the week's hours that did it", () => {
    // Four labouring days of 8 hours, then 7.6 hours cleaning on Friday.
    const days = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"];
    expect(
      note(
        cleaner,
        "2026-11-06T07:00",
        "2026-11-06T14:36",
        days.map((day, i) =>
          shift(`d${i}`, `${day}T07:00`, `${day}T15:00`, { card: labourer }),
        ),
      ),
    ).toMatchObject({ minutes: 96, reason: "week", priorMinutes: 1920 });
  });

  it("tells of a higher rate from earlier hours that day, with no more overtime (Codex re-check)", () => {
    // A Friday night shift's 2 hours on the Saturday put a Saturday
    // shift's first 2 hours at the later rate: 2 hours at 2.25, not 1.75.
    expect(
      note(labourer, "2026-11-07T10:00", "2026-11-07T14:00", [
        shift("fri", "2026-11-06T20:00", "2026-11-07T02:00", {
          card: labourer,
        }),
      ]),
    ).toEqual({
      minutes: 0,
      reason: "day",
      priorMinutes: 120,
      extraPayCents: 2884,
      extraBillCents: 2884,
    });
  });

  it("tells of overtime's later rate from earlier overtime that day, with no more overtime (Codex re-check)", () => {
    // 3 am to 7 am, then 6 pm to 10 pm, both outside a labourer's 7 am to
    // 6 pm: the first shift's overtime takes the day's first 2 hours at
    // 1.75, so all of the second's are at 2.25.
    expect(
      note(labourer, "2026-11-04T18:00", "2026-11-04T22:00", [
        shift("early", "2026-11-04T03:00", "2026-11-04T07:00", {
          card: labourer,
        }),
      ]),
    ).toEqual({
      minutes: 0,
      reason: "day",
      priorMinutes: 240,
      extraPayCents: 2884,
      extraBillCents: 2884,
    });
  });

  it("is none with no earlier hours, or when they add nothing", () => {
    expect(note(cleaner, "2026-11-04T07:00", "2026-11-04T17:00", [])).toBe(
      null,
    );
    // Sunday's rate is as high as overtime's.
    expect(
      note(cleaner, "2026-11-08T13:00", "2026-11-08T17:00", [
        shift("a", "2026-11-08T07:00", "2026-11-08T13:00", { card: cleaner }),
        shift("b", "2026-11-08T05:00", "2026-11-08T07:00", { card: cleaner }),
      ]),
    ).toBe(null);
  });
});
