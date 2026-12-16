import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

import type { EarlierHours } from "./overtime";
import {
  costShift,
  emptyMinutes,
  minuteSpan,
  NO_PRIOR_HOURS,
  splitShiftTally,
  type CostRules,
  type HoursRules,
  type MinutesByType,
  type PriorHours,
  type ShiftCost,
} from "./pay";

/**
 * Timesheets (brief §4.6): the hours a worker is paid, and the business
 * billed, for one booking. The database records them from clock-ins and
 * outs and keeps who approved, changed or queried them; this works out the
 * hours and their cost with the rates kept on the booking (brief §4.8).
 */

export type TimesheetStatus =
  | "submitted"
  | "approved"
  | "auto_approved"
  | "adjusted"
  | "disputed"
  | "rejected";

/** Hours in these statuses are paid and billed. */
export const PAYABLE_STATUSES: readonly TimesheetStatus[] = [
  "approved",
  "auto_approved",
  "adjusted",
];

export function isPayable(status: TimesheetStatus): boolean {
  return PAYABLE_STATUSES.includes(status);
}

export type TimesheetHours = {
  start: Date;
  finish: Date;
  /** Unpaid. */
  breakMinutes: number;
};

const MINUTE = 60_000;

/**
 * Minutes worked: start to finish, a part minute counted as a whole one
 * (`minuteSpan()`), less the break. Shifts, timesheets, overtime and the
 * payroll file all count minutes this way.
 */
export function workedMinutes(hours: TimesheetHours): number {
  const { start, end } = minuteSpan(hours.start, hours.finish);
  return Math.max(0, end - start - hours.breakMinutes);
}

/**
 * Minutes worked by rate type, with the card's award rules when it has
 * them and the worker's earlier hours with us that day and week (`prior`),
 * and those hours with these added; none when nothing was worked.
 */
export function timesheetTally(
  hours: TimesheetHours,
  rules: HoursRules,
  card?: CostRules["card"],
  prior: PriorHours = NO_PRIOR_HOURS,
): { minutes: MinutesByType; after: PriorHours } {
  if (workedMinutes(hours) === 0) {
    return { minutes: emptyMinutes(), after: prior };
  }
  return splitShiftTally(
    { start: hours.start, end: hours.finish, breakMinutes: hours.breakMinutes },
    rules,
    card,
    prior,
  );
}

/**
 * Pay and bill for a timesheet with the booking's rates. Short hours are
 * topped up to the minimum engagement (brief §4.5: someone who came is
 * paid at least that). After the worker's earlier hours with us that day
 * and week (`earlier`), it's worked out both ways they're read and the
 * higher pay wins (owner, 15/12/2026); `before` is the reading used.
 */
export function costTimesheet(
  hours: TimesheetHours,
  hoursRules: HoursRules,
  costRules: CostRules,
  earlier?: EarlierHours,
  bookedFinish?: Date,
): {
  minutes: MinutesByType;
  cost: ShiftCost;
  before: PriorHours;
  after: PriorHours;
} {
  const costAfter = (before: PriorHours) => {
    const { minutes, after } = timesheetTally(
      hours,
      hoursRules,
      costRules.card,
      before,
    );
    const cost = costShift(minutes, costRules, {
      lateOvertimeMinutes: lateOvertimeMinutes(minutes, hours, bookedFinish),
      paidToday: earlier?.paidToday,
    });
    return { minutes, cost, before, after };
  };
  const own = costAfter(earlier?.own ?? NO_PRIOR_HOURS);
  if (!earlier || sameHours(earlier.own, earlier.asThisShift)) return own;
  const asThisShift = costAfter(earlier.asThisShift);
  return asThisShift.cost.payCents > own.cost.payCents ? asThisShift : own;
}

function sameHours(a: PriorHours, b: PriorHours): boolean {
  return (
    a.dayOrdinaryMinutes === b.dayOrdinaryMinutes &&
    a.dayOvertimeMinutes === b.dayOvertimeMinutes &&
    a.saturdayMinutes === b.saturdayMinutes &&
    a.weekOrdinaryMinutes === b.weekOrdinaryMinutes
  );
}

/**
 * Overtime worked after the booked finish (owner, 03/11/2026): hours nobody
 * asked for the day before, which some allowances depend on. It's the
 * overtime, up to the time past the booked finish.
 */
export function lateOvertimeMinutes(
  minutes: MinutesByType,
  hours: TimesheetHours,
  bookedFinish: Date | undefined,
): number {
  if (!bookedFinish) return 0;
  const late = Math.max(
    0,
    minuteSpan(hours.start, hours.finish).end -
      Math.floor(bookedFinish.getTime() / MINUTE),
  );
  return Math.min(late, minutes.overtime + minutes.overtime_after);
}

/**
 * Started after the grace period (a setting), which counts against
 * reliability (brief §4.7: punctuality).
 */
export function isLateArrival(
  start: Date,
  shiftStart: Date,
  graceMinutes: number,
): boolean {
  return start.getTime() - shiftStart.getTime() > graceMinutes * MINUTE;
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Hours typed on a form, in the site's time zone: the start on whichever
 * day puts it nearest the rostered start, so 12:30 am on a 10 pm shift is
 * the next morning (Codex audit 02), and a finish no later than the start
 * the day after it.
 */
export function enteredHours(
  input: {
    rosteredStart: Date;
    start: string;
    finish: string;
    breakMinutes: number;
  },
  timeZone: string,
): TimesheetHours | { problem: string } {
  if (!TIME.test(input.start) || !TIME.test(input.finish)) {
    return { problem: "Enter the start and finish times." };
  }
  const rostered = input.rosteredStart.getTime();
  const rosteredDay = formatInTimeZone(
    input.rosteredStart,
    timeZone,
    "yyyy-MM-dd",
  );
  const [start, startDay] = [0, -1, 1]
    .map((days) => addDays(rosteredDay, days))
    .map(
      (day) =>
        [fromZonedTime(`${day}T${input.start}:00`, timeZone), day] as const,
    )
    .reduce((nearest, next) =>
      Math.abs(next[0].getTime() - rostered) <
      Math.abs(nearest[0].getTime() - rostered)
        ? next
        : nearest,
    );
  const finishDay =
    input.finish <= input.start ? addDays(startDay, 1) : startDay;
  const finish = fromZonedTime(`${finishDay}T${input.finish}:00`, timeZone);
  const length = (finish.getTime() - start.getTime()) / MINUTE;
  if (!Number.isInteger(input.breakMinutes) || input.breakMinutes < 0) {
    return { problem: "Enter the break in whole minutes." };
  }
  if (input.breakMinutes >= length) {
    return { problem: "The break must be shorter than the time worked." };
  }
  return { start, finish, breakMinutes: input.breakMinutes };
}
