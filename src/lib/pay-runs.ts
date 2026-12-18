import { createHash } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import { formatInTimeZone } from "date-fns-tz";

import type { PayrollTimesheetLine } from "@/adapters/payroll";
import {
  STATE_TIME_ZONES,
  type CostRules,
  type HoursRules,
  type ShiftCost,
  type StateCode,
} from "@/domain/pay";
import {
  costCancellation,
  invoicesFor,
  weekEndsAt,
  type InvoiceDraft,
  type Week,
} from "@/domain/pay-runs";
import { workedMinutes } from "@/domain/timesheets";

import { TIME_ZONE, dateKeyIn, formatCents, zoneOf } from "./format";
import {
  cancellationWhy,
  hoursWhen,
  invoiceParts,
  lineDescription,
  payrollWorkType,
  type InvoicePart,
} from "./pay-run-format";
import { allRows } from "./supabase/all-rows";
import type { Database, Json } from "./supabase/database.types";
import { workerName } from "./timesheet-format";

type Client = SupabaseClient<Database>;

/** A line as save_pay_run() takes it: one booking's hours or cancellation. */
export type PayRunLine = {
  kind: "hours" | "cancellation";
  assignment_id: string;
  timesheet_id: string | null;
  worker_id: string;
  business_id: string;
  /** The shift's day in Sydney. */
  work_date: string;
  /** What payroll pays: the hours as approved, or a cancellation's paid hours. */
  start_at: string | null;
  finish_at: string | null;
  break_minutes: number | null;
  /** Hours charged, minimum engagement included. */
  hours: number;
  work_type: string;
  site_name: string;
  /** Urgent call-out loading, paid on top. */
  allowance_cents: number;
  pay_cents: number;
  /** Excluding GST. */
  bill_cents: number;
  description: string;
  /** When: the hours worked, or why a cancellation is charged. */
  detail: string;
  /** The charge by rate, adding up to `bill_cents` (owner, 04/11/2026). */
  parts: InvoicePart[];
};

export type PayRunSettings = {
  daily_overtime_after_hours: number;
  night_hours: { start: string; end: string };
  gst_pct: number;
  invoice_payment_terms_days: number;
};

/** Approved hours a run holds back, for our team to look into. */
export type HeldHours = {
  timesheetId: string;
  worker: string;
  startAt: string;
  /** The site's state, for its time zone. */
  state: string | null;
};

export type PayRunPlan = {
  week: Week;
  lines: PayRunLine[];
  invoices: InvoiceDraft[];
  /** Hours from the week or before still waiting for the business. */
  waiting: number;
  /** Hours queried by the business and not yet settled. */
  queried: number;
  /**
   * Approved hours held back while the worker's hours from a shift booked
   * earlier that week (owner, 15/12/2026), or from one shortly before that
   * decides whether they had the rest between shifts (Codex review), aren't
   * settled: whose, and when, earliest first (Codex targeted re-check).
   */
  held: HeldHours[];
  /** Owed, but with no rates to work them out: left for a later run. */
  skipped: number;
  /** Workers being paid who have no payroll employee ID yet. */
  missingPayrollIds: string[];
};

/**
 * What an admin checks before issuing a week: every line and invoice, as a
 * short code. The run is issued only if the plan still has the same one
 * (Codex audit 02), so nothing that changed since they checked goes out.
 */
export function planFingerprint(
  plan: Pick<PayRunPlan, "week" | "lines" | "invoices">,
): string {
  const key = (line: PayRunLine) =>
    `${line.kind}|${line.assignment_id}|${line.timesheet_id ?? ""}`;
  const lines = [...plan.lines].sort((a, b) => key(a).localeCompare(key(b)));
  const invoices = [...plan.invoices].sort((a, b) =>
    a.business_id.localeCompare(b.business_id),
  );
  return createHash("sha256")
    .update(JSON.stringify({ week: plan.week, lines, invoices }))
    .digest("hex");
}

/** PostgREST URLs have a length limit, so long id lists go in batches. */
async function inBatches<T>(
  ids: readonly string[],
  load: (batch: string[]) => Promise<T[]>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    rows.push(...(await load(ids.slice(i, i + 100))));
  }
  return rows;
}

function hoursOf(minutes: number): number {
  return Math.round((minutes / 60) * 100) / 100;
}

function numberOrNull(value: number | string | null): number | null {
  return value === null ? null : Number(value);
}

/**
 * The approved hours a week's run would pay. A worker's hours add up across
 * their week (owner, 02/11/2026), so a booking cancelled or changed since
 * can move overtime between their shifts: these are costed again just
 * before planning.
 */
export async function owedTimesheetIdsWith(
  client: Client,
  week: Week,
): Promise<string[]> {
  const owed = await owedUntil(
    client,
    weekEndsAt(week, TIME_ZONE).toISOString(),
  );
  return owed.flatMap((candidate) =>
    candidate.timesheet_id ? [candidate.timesheet_id] : [],
  );
}

/** Everything a run up to a moment can pay, however many lines. */
function owedUntil(client: Client, until: string) {
  return allRows("what's owed", (first, last) =>
    client
      .rpc("pay_run_candidates", { p_until: until })
      .order("assignment_id")
      .range(first, last),
  );
}

/** How many timesheets from before a moment are in a state. */
async function countHours(
  client: Client,
  status: "submitted" | "disputed",
  until: string,
): Promise<number> {
  const { count, error } = await client
    .from("timesheets")
    .select("id", { count: "exact", head: true })
    .eq("status", status)
    .lt("start_at", until);
  if (error) throw new Error(`Couldn't count hours: ${error.message}`);
  return count ?? 0;
}

/** The approved hours a run up to a moment holds back, earliest first. */
async function loadHeld(client: Client, until: string): Promise<HeldHours[]> {
  const held = await allRows("held hours", (first, last) =>
    client
      .rpc("pay_run_held", { p_until: until })
      .order("timesheet_id")
      .range(first, last),
  );
  const sheets = await inBatches(
    held.map((row) => row.timesheet_id),
    async (batch) => {
      const { data, error } = await client
        .from("timesheets")
        .select(
          "id, start_at, workers(preferred_name, legal_first_name, legal_last_name), jobs(sites(state))",
        )
        .in("id", batch);
      if (error) throw new Error(`Couldn't load held hours: ${error.message}`);
      return data ?? [];
    },
  );
  return sheets
    .map((sheet) => ({
      timesheetId: sheet.id,
      worker: sheet.workers ? workerName(sheet.workers) : "A worker",
      startAt: sheet.start_at,
      state: sheet.jobs?.sites?.state ?? null,
    }))
    .sort(
      (a, b) =>
        a.startAt.localeCompare(b.startAt) || a.worker.localeCompare(b.worker),
    );
}

/**
 * Works out a week's run without saving it (brief §4.8): every line owed
 * from that week or before, and one invoice per business issued on
 * `issuedOn`. Approved hours are paid as costed, so cost them first
 * (costTimesheetsWith). Rates are admin-only, so `client` holds the
 * service-role key.
 */
export async function planPayRunWith(
  client: Client,
  week: Week,
  settings: PayRunSettings,
  issuedOn: string,
): Promise<PayRunPlan> {
  const until = weekEndsAt(week, TIME_ZONE).toISOString();
  const owed = await owedUntil(client, until);

  const [bookings, sheets, waiting, queried, held] = await Promise.all([
    inBatches(
      owed.map((c) => c.assignment_id),
      async (batch) => {
        const { data, error } = await client
          .from("assignments")
          .select(
            "id, worker_id, cancellation_charge_hours, cancellation_pay_hours, workers(preferred_name, legal_first_name, legal_last_name, payroll_employee_id), shifts(starts_at, ends_at, break_minutes, jobs(business_id, level, sites(name, state), categories(name))), assignment_rates(cost_rules), attendance_events(kind)",
          )
          .in("id", batch);
        if (error) throw new Error(`Couldn't load bookings: ${error.message}`);
        return data ?? [];
      },
    ),
    inBatches(
      owed.flatMap((c) => (c.kind === "hours" ? [c.timesheet_id] : [])),
      async (batch) => {
        const { data, error } = await client
          .from("timesheets")
          .select(
            "id, start_at, finish_at, break_minutes, timesheet_costs(start_at, finish_at, break_minutes, paid_minutes, pay_cents, bill_cents, cost)",
          )
          .in("id", batch);
        if (error) throw new Error(`Couldn't load hours: ${error.message}`);
        return data ?? [];
      },
    ),
    countHours(client, "submitted", until),
    countHours(client, "disputed", until),
    loadHeld(client, until),
  ]);

  const bookingById = new Map(bookings.map((b) => [b.id, b]));
  const sheetById = new Map(sheets.map((s) => [s.id, s]));
  const cancelledStates = [
    ...new Set(
      owed.flatMap((c) =>
        c.kind === "cancellation"
          ? (bookingById.get(c.assignment_id)?.shifts?.jobs?.sites?.state ?? [])
          : [],
      ),
    ),
  ];
  const { data: holidays, error: holidaysError } = cancelledStates.length
    ? await client
        .from("public_holidays")
        .select("state, date")
        .in("state", cancelledStates)
    : { data: [], error: null };
  if (holidaysError) {
    throw new Error(`Couldn't load public holidays: ${holidaysError.message}`);
  }
  const hoursRulesFor = (state: StateCode): HoursRules => ({
    timeZone: STATE_TIME_ZONES[state],
    publicHolidays: new Set(
      (holidays ?? []).filter((h) => h.state === state).map((h) => h.date),
    ),
    overtimeAfterMinutes: Math.round(settings.daily_overtime_after_hours * 60),
    night: settings.night_hours,
  });

  const lines: PayRunLine[] = [];
  const missingPayrollIds = new Set<string>();
  let skipped = 0;
  for (const candidate of owed) {
    const booking = bookingById.get(candidate.assignment_id);
    const shift = booking?.shifts;
    const job = shift?.jobs;
    const site = job?.sites;
    if (!booking?.workers || !shift || !job || !site) {
      skipped++;
      continue;
    }
    const name = workerName(booking.workers);
    const category = job.categories?.name ?? "Work";
    // Dates and times on the line are the site's local time.
    const timeZone = zoneOf(site.state);
    const facts = {
      assignment_id: booking.id,
      worker_id: booking.worker_id,
      business_id: job.business_id,
      work_date: dateKeyIn(shift.starts_at, timeZone),
      work_type: payrollWorkType(category, job.level),
      site_name: site.name,
      description: lineDescription(name, category, site.name),
    };
    let line: PayRunLine;
    if (candidate.kind === "hours") {
      const sheet = sheetById.get(candidate.timesheet_id);
      const cost = sheet?.timesheet_costs;
      if (
        !sheet ||
        !cost ||
        cost.start_at !== sheet.start_at ||
        cost.finish_at !== sheet.finish_at ||
        cost.break_minutes !== sheet.break_minutes
      ) {
        skipped++;
        continue;
      }
      const shiftCost = cost.cost as unknown as ShiftCost;
      line = {
        ...facts,
        // The day the hours started, which a late start can move past
        // midnight, so the date matches the times (Codex re-check).
        work_date: dateKeyIn(sheet.start_at, timeZone),
        kind: "hours",
        timesheet_id: sheet.id,
        start_at: sheet.start_at,
        finish_at: sheet.finish_at,
        break_minutes: sheet.break_minutes,
        hours: hoursOf(cost.paid_minutes),
        allowance_cents: shiftCost.urgentPayCents ?? 0,
        pay_cents: cost.pay_cents,
        bill_cents: cost.bill_cents,
        detail: hoursWhen(
          {
            start: sheet.start_at,
            finish: sheet.finish_at,
            breakMinutes: sheet.break_minutes,
          },
          timeZone,
        ),
        parts: invoiceParts(shiftCost),
      };
    } else {
      const rules = booking.assignment_rates?.cost_rules as unknown as
        CostRules | undefined;
      const state = site.state as StateCode;
      if (!rules || !(state in STATE_TIME_ZONES)) {
        skipped++;
        continue;
      }
      const arrived = booking.attendance_events.some(
        (e) => e.kind === "clock_in" || e.kind === "arrival_confirmed",
      );
      const cost = costCancellation(
        {
          shift: {
            start: new Date(shift.starts_at),
            end: new Date(shift.ends_at),
            breakMinutes: shift.break_minutes,
          },
          chargeHours: numberOrNull(booking.cancellation_charge_hours),
          payHours: numberOrNull(booking.cancellation_pay_hours),
          arrived,
        },
        hoursRulesFor(state),
        rules,
      );
      if (cost.bill.billCents === 0 && cost.pay.payCents === 0) continue;
      const paid = cost.payMinutes > 0;
      line = {
        ...facts,
        kind: "cancellation",
        timesheet_id: null,
        start_at: paid ? shift.starts_at : null,
        finish_at: paid
          ? new Date(
              Date.parse(shift.starts_at) + cost.payMinutes * 60_000,
            ).toISOString()
          : null,
        break_minutes: paid ? 0 : null,
        hours: hoursOf(cost.billMinutes),
        allowance_cents: cost.pay.urgentPayCents,
        pay_cents: cost.pay.payCents,
        bill_cents: cost.bill.billCents,
        detail: cancellationWhy(shift.starts_at, arrived, timeZone),
        parts: invoiceParts(cost.bill),
      };
    }
    lines.push(line);
    if (line.pay_cents > 0 && !booking.workers.payroll_employee_id) {
      missingPayrollIds.add(name);
    }
  }
  lines.sort(
    (a, b) =>
      a.business_id.localeCompare(b.business_id) ||
      a.work_date.localeCompare(b.work_date) ||
      a.description.localeCompare(b.description),
  );

  const businessIds = [...new Set(lines.map((line) => line.business_id))];
  const terms = new Map(
    (
      await inBatches(businessIds, async (batch) => {
        const { data, error } = await client
          .from("businesses")
          .select("id, payment_terms_days")
          .in("id", batch);
        if (error) throw new Error(`Couldn't load terms: ${error.message}`);
        return data ?? [];
      })
    ).map((b) => [b.id, b.payment_terms_days]),
  );

  return {
    week,
    lines,
    invoices: invoicesFor(lines, {
      issuedOn,
      gstPct: settings.gst_pct,
      termsDays: (id) => terms.get(id) ?? settings.invoice_payment_terms_days,
    }),
    waiting,
    queried,
    held,
    skipped,
    missingPayrollIds: [...missingPayrollIds].sort(),
  };
}

/**
 * Saves a planned run (save_pay_run checks nothing changed meanwhile) and
 * returns its id. `runBy` is the admin, or null for the scheduled run; a
 * catch-up (`catchUp`) follows the week's own run (Audit 05).
 */
export async function savePayRunWith(
  client: Client,
  plan: PayRunPlan,
  runBy: string | null,
  catchUp = false,
): Promise<string> {
  const { data, error } = await client.rpc("save_pay_run", {
    p_period_start: plan.week.start,
    p_run_by: runBy as string,
    p_invoices: plan.invoices as unknown as Json,
    p_lines: plan.lines as unknown as Json,
    // Only when it is one, so a week's run is saved as before.
    ...(catchUp ? { p_catch_up: true } : {}),
  });
  if (error) throw new Error(error.message);
  return data;
}

/** HH:mm at the site, as payroll imports expect. */
function clockTime(value: string, timeZone: string): string {
  return formatInTimeZone(new Date(value), timeZone, "HH:mm");
}

/**
 * Payroll rows for a run's lines (plan question 6): the raw times, work
 * type, site and allowances of everything that pays the worker, with a
 * note where the pay isn't just the hours worked.
 */
export function payrollLines(
  rows: readonly {
    kind: "hours" | "cancellation";
    work_date: string;
    start_at: string | null;
    finish_at: string | null;
    break_minutes: number | null;
    hours: number;
    work_type: string;
    site_name: string;
    allowance_cents: number;
    pay_cents: number;
    /** The hours' costing, for the rate card's allowances by name. */
    timesheets?: {
      timesheet_costs: { cost: unknown } | null;
    } | null;
    workers: {
      legal_first_name: string | null;
      legal_last_name: string | null;
      payroll_employee_id: string | null;
    } | null;
    businesses: { legal_name: string; trading_name: string | null } | null;
    /** For the site's time zone. */
    assignments?: {
      shifts: { jobs: { sites: { state: string } | null } | null } | null;
    } | null;
  }[],
): PayrollTimesheetLine[] {
  return rows.flatMap((row) => {
    if (row.pay_cents <= 0 || !row.start_at || !row.finish_at) return [];
    const timeZone = zoneOf(row.assignments?.shifts?.jobs?.sites?.state);
    const minutes = workedMinutes({
      start: new Date(row.start_at),
      finish: new Date(row.finish_at),
      breakMinutes: row.break_minutes ?? 0,
    });
    const hours = Number(row.hours);
    const cost = row.timesheets?.timesheet_costs?.cost as ShiftCost | undefined;
    const notes = [
      row.kind === "cancellation"
        ? "Cancelled late by the business: paid, not worked"
        : hours * 60 > minutes + 0.5
          ? `Minimum engagement: pay ${hours} h`
          : "",
      // The extra is paid as its own amount, on top of the award's rates
      // for these times (owner, 16/12/2026).
      cost?.shortRest
        ? `Started without the rest between shifts: the short rest top-up pays the whole shift at least ${formatCents(cost.shortRest.payRateCents)} an hour`
        : "",
    ]
      .filter(Boolean)
      .join(". ");
    const business =
      row.businesses?.trading_name ?? row.businesses?.legal_name ?? "";
    return [
      {
        payrollEmployeeId: row.workers?.payroll_employee_id ?? "",
        workerName: [
          row.workers?.legal_last_name,
          row.workers?.legal_first_name,
        ]
          .filter(Boolean)
          .join(", "),
        date: row.work_date,
        start: clockTime(row.start_at, timeZone),
        end: clockTime(row.finish_at, timeZone),
        breakMinutes: row.break_minutes ?? 0,
        workType: row.work_type,
        location: business ? `${business} – ${row.site_name}` : row.site_name,
        allowances: [
          ...(row.allowance_cents > 0
            ? [
                {
                  name: "Urgent call-out loading",
                  amountCents: row.allowance_cents,
                },
              ]
            : []),
          ...(cost?.allowances ?? []).map((a) => ({
            name: a.name,
            amountCents: a.payCents,
          })),
          ...(cost?.shortRest
            ? [
                {
                  name: "Short rest top-up",
                  amountCents: cost.shortRest.payCents,
                },
              ]
            : []),
        ],
        notes,
      },
    ];
  });
}
