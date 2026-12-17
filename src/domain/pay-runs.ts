import { fromZonedTime } from "date-fns-tz";

import {
  costShift,
  emptyMinutes,
  mainType,
  percentOf,
  splitShift,
  type CostRules,
  type HoursRules,
  type ShiftCost,
  type ShiftTimes,
} from "./pay";
import type { DayType } from "./rates";

/**
 * The weekly pay and billing run (brief §4.8). Each week, Monday to Sunday
 * in Sydney, is run once: approved hours not yet paid, from that week or
 * before, become payroll lines and one invoice per business with a line
 * per worker per shift, and late cancellations add their charges. Dates
 * are yyyy-mm-dd calendar dates.
 */

const WEEKDAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

export type Weekday = (typeof WEEKDAYS)[number];

export type Week = { start: string; end: string };

const DAY = 86_400_000;

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY)
    .toISOString()
    .slice(0, 10);
}

/** 0 for a Monday through 6 for a Sunday. */
function dayOfWeek(date: string): number {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/** The Monday-to-Sunday week a date falls in. */
export function weekOf(date: string): Week {
  const start = addDays(date, -dayOfWeek(date));
  return { start, end: addDays(start, 6) };
}

/** The week a run on `today` covers: the last full week before today's. */
export function lastFullWeek(today: string): Week {
  return weekOf(addDays(today, -7));
}

/**
 * Whether this week's run day has come: from the run day to Sunday. Last
 * week's run waits for an admin to check from then (owner, 14/11/2026).
 */
export function runDayReached(today: string, runDay: Weekday): boolean {
  return dayOfWeek(today) >= WEEKDAYS.indexOf(runDay);
}

/** Whether `today` is the weekly run day (a setting). */
export function isRunDay(today: string, runDay: Weekday): boolean {
  return WEEKDAYS[dayOfWeek(today)] === runDay;
}

/**
 * When a week's pay is due: its run day the week after, when the rest of
 * its pay goes. A catch-up run's workers are paid by then, or straight
 * away once it's passed (Audit 05).
 */
export function paydayOf(week: Week, runDay: Weekday): string {
  return addDays(week.end, 1 + WEEKDAYS.indexOf(runDay));
}

/** Midnight at the end of the week's Sunday, local time. */
export function weekEndsAt(week: Week, timeZone: string): Date {
  return fromZonedTime(`${addDays(week.end, 1)}T00:00:00`, timeZone);
}

export type Cancellation = {
  /** The shift as it was rostered. */
  shift: ShiftTimes;
  /** Recorded when the business cancelled late. */
  chargeHours: number | null;
  payHours: number | null;
  /** The worker had clocked in, or been confirmed on site. */
  arrived: boolean;
};

export type CancellationCost = {
  /** The rate that would have covered most of the shift. */
  type: DayType;
  billMinutes: number;
  payMinutes: number;
  /** The charge, excluding GST. */
  bill: ShiftCost;
  /** The worker's pay, with any urgent allowance. */
  pay: ShiftCost;
};

/**
 * A late business cancellation (plan question 8): the business is charged
 * the hours recorded when it cancelled, and the worker paid them if that
 * setting was on, at the rate that would have covered most of the shift.
 * A worker who had already arrived is paid, and the business charged, at
 * least the minimum engagement.
 */
export function costCancellation(
  cancellation: Cancellation,
  hoursRules: HoursRules,
  costRules: CostRules,
): CancellationCost {
  const type = mainType(
    splitShift(cancellation.shift, hoursRules, costRules.card),
  );
  const engagement = cancellation.arrived ? costRules.minEngagementMinutes : 0;
  const minutesOf = (hours: number | null) =>
    Math.max(Math.round((hours ?? 0) * 60), engagement);
  const billMinutes = minutesOf(cancellation.chargeHours);
  const payMinutes = minutesOf(cancellation.payHours);
  // Not worked, so no allowances.
  const at = (minutes: number) =>
    costShift(
      { ...emptyMinutes(), [type]: minutes },
      { ...costRules, minEngagementMinutes: 0, allowances: [] },
    );
  return {
    type,
    billMinutes,
    payMinutes,
    bill: at(billMinutes),
    pay: at(payMinutes),
  };
}

export type InvoiceDraft = {
  business_id: string;
  issued_on: string;
  due_on: string;
  /** Excluding GST. */
  subtotal_cents: number;
  gst_cents: number;
  total_cents: number;
};

/**
 * One invoice per business for its lines, with GST worked out once on the
 * subtotal and payment due on the business's account terms.
 */
export function invoicesFor(
  lines: readonly { business_id: string; bill_cents: number }[],
  options: {
    issuedOn: string;
    gstPct: number;
    termsDays: (businessId: string) => number;
  },
): InvoiceDraft[] {
  const subtotals = new Map<string, number>();
  for (const line of lines) {
    subtotals.set(
      line.business_id,
      (subtotals.get(line.business_id) ?? 0) + line.bill_cents,
    );
  }
  return [...subtotals].map(([businessId, subtotal]) => {
    const gst = percentOf(subtotal, options.gstPct);
    return {
      business_id: businessId,
      issued_on: options.issuedOn,
      due_on: addDays(options.issuedOn, options.termsDays(businessId)),
      subtotal_cents: subtotal,
      gst_cents: gst,
      total_cents: subtotal + gst,
    };
  });
}

/** Issued, and the due date has passed. */
export function isOverdue(
  invoice: { status: string; due_on: string },
  today: string,
): boolean {
  return invoice.status === "issued" && invoice.due_on < today;
}

/**
 * An invoice still to finish (Audit 05): its PDF isn't made, or it's
 * unpaid and hasn't been emailed. A paid or credited one isn't emailed
 * late, as the email asks for payment. UNFINISHED_INVOICES is the same
 * rule as a database filter.
 */
export function invoiceUnfinished(invoice: {
  status: string;
  pdf_path: string | null;
  emailed_at: string | null;
}): boolean {
  return (
    !invoice.pdf_path || (invoice.status === "issued" && !invoice.emailed_at)
  );
}

export const UNFINISHED_INVOICES =
  "pdf_path.is.null,and(status.eq.issued,emailed_at.is.null)";

/**
 * What's left to pay on an invoice after its credit notes, and the GST in
 * it, for its emails; null once it's been paid or credited in full, as they
 * ask for payment. Read the invoice with its credit notes in one request
 * just before an email goes, so the two figures agree (Codex re-check).
 */
export function owedOn(invoice: {
  status: string;
  total_cents: number;
  gst_cents: number;
  credited_cents: number;
  credit_notes: { gst_cents: number }[];
}): { totalCents: number; gstCents: number } | null {
  if (invoice.status !== "issued") return null;
  const creditedGst = invoice.credit_notes.reduce(
    (sum, note) => sum + note.gst_cents,
    0,
  );
  return {
    totalCents: invoice.total_cents - invoice.credited_cents,
    gstCents: invoice.gst_cents - creditedGst,
  };
}

/** Overdue reminders an invoice gets at most. */
export const MAX_INVOICE_REMINDERS = 4;

/** Whole days from one yyyy-mm-dd date to another. */
function daysFrom(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  );
}

/**
 * Whether an unpaid invoice is due an overdue reminder today (Sydney
 * date): the day after it falls due, then every `everyDays` days while
 * it's unpaid, up to MAX_INVOICE_REMINDERS. 0 days turns reminders off.
 */
export function reminderDue(
  invoice: {
    status: string;
    due_on: string;
    reminders_sent: number;
    last_reminder_on: string | null;
  },
  today: string,
  everyDays: number,
): boolean {
  if (everyDays <= 0 || !isOverdue(invoice, today)) return false;
  if (invoice.reminders_sent >= MAX_INVOICE_REMINDERS) return false;
  if (!invoice.last_reminder_on) return true;
  return daysFrom(invoice.last_reminder_on, today) >= everyDays;
}
