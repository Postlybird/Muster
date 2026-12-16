/**
 * Overtime across a worker's shifts (owner, 02/11/2026). We employ every
 * worker for every shift, so their hours with us add up: past the daily
 * limit (the rate card's, or the setting) or the weekly one (the setting,
 * 38 hours, Monday to Sunday), hours are overtime. They're added up in the
 * order the shifts were booked, so the business whose booking takes a
 * worker past a limit is the one charged, and the one we can warn first.
 *
 * Pure functions: the caller loads the worker's bookings. Days are the
 * site's local yyyy-mm-dd.
 */

import {
  NO_PRIOR_HOURS,
  type CostRules,
  type HoursRules,
  type PriorHours,
} from "./pay";
import type { RateCard } from "./rates";
import {
  costTimesheet,
  timesheetTally,
  type TimesheetHours,
} from "./timesheets";

/** One of a worker's bookings, as far as their hours go. */
export type BookedHours = {
  /** The shift it's for. */
  shiftId: string;
  /** When it was booked: earlier bookings count first. */
  bookedAt: string;
  /** The local date the shift starts on. */
  day: string;
  /** Worked minutes: the hours once they're in, else the roster. */
  minutes: number;
  /** The daily overtime limit on its rates. */
  dailyLimitMinutes: number;
};

export type OvertimeLimits = {
  /** Ordinary minutes in a day, from the shift's rate card or the setting. */
  dailyMinutes: number;
  /** Ordinary minutes in a week, from the setting. */
  weeklyMinutes: number;
};

/** The Monday (yyyy-mm-dd) of a date's week. */
export function weekStart(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  const fromMonday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - fromMonday);
  return date.toISOString().slice(0, 10);
}

/**
 * The Saturday (yyyy-mm-dd) whose hours a shift starting on `day` can
 * work: that day, the next for a Friday night shift, or none.
 */
function saturdayOf(day: string): string | null {
  const date = new Date(`${day}T00:00:00Z`);
  const weekday = date.getUTCDay();
  if (weekday === 6) return day;
  if (weekday !== 5) return null;
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/** Booking order: when they were booked, then the shift, so ties never both count first. */
function byBooking(
  a: { bookedAt: string; shiftId: string },
  b: { bookedAt: string; shiftId: string },
): number {
  if (a.bookedAt !== b.bookedAt) return a.bookedAt < b.bookedAt ? -1 : 1;
  if (a.shiftId !== b.shiftId) return a.shiftId < b.shiftId ? -1 : 1;
  return 0;
}

/** One of a worker's bookings, as their pay reads it. */
export type BookedShift = {
  shiftId: string;
  bookedAt: string;
  /** The local date its hours start on. */
  day: string;
  /** The timesheet's hours once they're in, else the roster's. */
  hours: TimesheetHours;
  /** Its state's time zone and public holidays, and the settings. */
  rules: HoursRules;
  /** The rate card kept with it, if any. */
  card?: RateCard;
  /** Its once-a-day allowances, by name. */
  dailyAllowances: readonly string[];
};

/** A worker's hours with us before a shift, both ways the pay reads them. */
export type EarlierHours = {
  /** Each earlier shift on its own rates. */
  own: PriorHours;
  /** All of them on this shift's rates. */
  asThisShift: PriorHours;
  /** Once-a-day allowances a shift booked earlier that day carries. */
  paidToday: readonly string[];
};

/**
 * A worker's hours with us before a shift: those of their bookings that
 * week booked before it (all of them for a shift they're not booked on
 * yet, `bookedAt` null), added up in the order they were booked, so the
 * business whose booking goes past a limit pays the overtime. Until the
 * award question is answered they're read two ways and the pay takes the
 * higher (owner, 15/12/2026): each earlier shift on its own rates, and all
 * of them on this shift's (`card`).
 */
export function hoursBefore(
  target: { shiftId: string; bookedAt: string | null; day: string },
  bookings: readonly BookedShift[],
  card?: RateCard,
): EarlierHours {
  const week = weekStart(target.day);
  const earlier = bookings
    .filter(
      (booking) =>
        booking.shiftId !== target.shiftId &&
        weekStart(booking.day) === week &&
        (target.bookedAt === null ||
          byBooking(booking, { ...target, bookedAt: target.bookedAt }) < 0),
    )
    .sort(byBooking);
  const tally = (cardOf: (booking: BookedShift) => RateCard | undefined) => {
    const days = new Map<string, PriorHours>();
    // Saturday hours count by the Saturday they're worked, whichever day
    // their shift started, so a Friday night shift's count towards that
    // Saturday's later rate (Codex re-check).
    const saturdays = new Map<string, number>();
    const priorOn = (day: string, weekOrdinaryMinutes: number) => {
      const saturday = saturdayOf(day);
      return {
        ...(days.get(day) ?? NO_PRIOR_HOURS),
        saturdayMinutes: saturday ? (saturdays.get(saturday) ?? 0) : 0,
        weekOrdinaryMinutes,
      };
    };
    let weekOrdinaryMinutes = 0;
    for (const booking of earlier) {
      const { after } = timesheetTally(
        booking.hours,
        booking.rules,
        cardOf(booking),
        priorOn(booking.day, weekOrdinaryMinutes),
      );
      days.set(booking.day, after);
      const saturday = saturdayOf(booking.day);
      if (saturday) saturdays.set(saturday, after.saturdayMinutes);
      weekOrdinaryMinutes = after.weekOrdinaryMinutes;
    }
    return priorOn(target.day, weekOrdinaryMinutes);
  };
  return {
    own: tally((booking) => booking.card),
    asThisShift: tally(() => card),
    paidToday: [
      ...new Set(
        earlier
          .filter((booking) => booking.day === target.day)
          .flatMap((booking) => booking.dailyAllowances),
      ),
    ],
  };
}

/** Overtime on a shift from the worker's earlier hours, for telling people. */
export type OvertimeNote = {
  /**
   * Minutes of the shift that are overtime only because of other shifts;
   * none when they only raise its rate (Saturday's or overtime's later
   * rate).
   */
  minutes: number;
  /** The worker's hours with us before it: that day, or (when that's what did it) that week. */
  reason: "day" | "week";
  priorMinutes: number;
  /** Extra pay for the worker, and extra charge (excluding GST) for the business. */
  extraPayCents: number;
  extraBillCents: number;
};

/**
 * How much of a shift is overtime only because of the worker's earlier
 * hours with us, whatever it's paid at (on a Saturday or Sunday the day's
 * own rate can be as high), and what that adds, as the pay works it out.
 * Null when it adds nothing.
 */
export function overtimeNote(
  hours: TimesheetHours,
  hoursRules: HoursRules,
  costRules: CostRules,
  earlier: EarlierHours,
): OvertimeNote | null {
  const overtimeFrom = (prior: PriorHours) =>
    timesheetTally(hours, hoursRules, costRules.card, prior).after
      .dayOvertimeMinutes - prior.dayOvertimeMinutes;
  const alone = costTimesheet(hours, hoursRules, costRules, {
    own: NO_PRIOR_HOURS,
    asThisShift: NO_PRIOR_HOURS,
    paidToday: earlier.paidToday,
  });
  const withOthers = costTimesheet(hours, hoursRules, costRules, earlier);
  const { before } = withOthers;
  const ownOvertime = overtimeFrom(NO_PRIOR_HOURS);
  const minutes = overtimeFrom(before) - ownOvertime;
  const extraPayCents = withOthers.cost.payCents - alone.cost.payCents;
  const extraBillCents = withOthers.cost.billCents - alone.cost.billCents;
  if (extraPayCents <= 0 && extraBillCents <= 0) return null;
  const dayMinutes = before.dayOrdinaryMinutes + before.dayOvertimeMinutes;
  if (minutes <= 0) {
    // No more overtime, but a later rate all the same, from hours already
    // worked that day: Saturday's (a Friday night shift's count), or
    // overtime's after its first 2 hours (Codex re-check).
    return {
      minutes: 0,
      reason: "day",
      priorMinutes: Math.max(dayMinutes, before.saturdayMinutes),
      extraPayCents,
      extraBillCents,
    };
  }
  // Whichever did more of it: the day's hours, or the week's.
  const byDay = overtimeFrom({ ...before, weekOrdinaryMinutes: 0 });
  const byWeek = overtimeFrom({
    ...NO_PRIOR_HOURS,
    weekOrdinaryMinutes: before.weekOrdinaryMinutes,
  });
  const reason = dayMinutes > 0 && byDay >= byWeek ? "day" : "week";
  return {
    minutes,
    reason,
    priorMinutes: reason === "day" ? dayMinutes : before.weekOrdinaryMinutes,
    extraPayCents,
    extraBillCents,
  };
}

/**
 * Whether a worker's other hours put some of a shift into overtime that it
 * wouldn't have on its own: the check for shifts workers take themselves,
 * which the business hasn't opened to workers on overtime. `others` are the
 * worker's other bookings; those in the shift's week count. Each day counts
 * towards the week up to the highest daily limit of its bookings and this
 * shift, so the check is never laxer than the pay, which reads each earlier
 * shift on its own rates and all of them on this shift's (owner,
 * 15/12/2026). The database's overtime_from_other_shifts() is the same.
 */
export function overtimeFromOtherShifts(
  shift: { day: string; minutes: number },
  others: readonly BookedHours[],
  limits: OvertimeLimits,
): boolean {
  const week = weekStart(shift.day);
  const days = new Map<string, { minutes: number; cap: number }>();
  for (const booking of others) {
    if (weekStart(booking.day) !== week) continue;
    const day = days.get(booking.day);
    days.set(booking.day, {
      minutes: (day?.minutes ?? 0) + booking.minutes,
      cap: Math.max(day?.cap ?? limits.dailyMinutes, booking.dailyLimitMinutes),
    });
  }
  let weekOrdinary = 0;
  for (const day of days.values()) {
    weekOrdinary += Math.min(day.minutes, day.cap);
  }
  const today = days.get(shift.day) ?? {
    minutes: 0,
    cap: limits.dailyMinutes,
  };
  const weekAfter =
    weekOrdinary -
    Math.min(today.minutes, today.cap) +
    Math.min(today.minutes + shift.minutes, today.cap);
  return (
    (today.minutes > 0 &&
      today.minutes + shift.minutes > limits.dailyMinutes) ||
    weekAfter > limits.weeklyMinutes
  );
}
