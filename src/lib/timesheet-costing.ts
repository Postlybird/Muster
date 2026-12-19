import type { SupabaseClient } from "@supabase/supabase-js";

import { hoursBefore, weekStart } from "@/domain/overtime";
import type { CostRules } from "@/domain/pay";
import { shortRests, type ShortRest } from "@/domain/rest";
import {
  costTimesheet,
  isPayable,
  PAYABLE_STATUSES,
} from "@/domain/timesheets";

import {
  bookedShiftOf,
  loadBookedHours,
  loadHoursRules,
  type HoursSettings,
} from "./booked-hours";
import { dateKeyIn, formatCents, zoneOf } from "./format";
import type { Database, Json } from "./supabase/database.types";

type Client = SupabaseClient<Database>;

/** Ids are read in batches, so a request's address stays short. */
const BATCH = 200;

function batches<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += BATCH) {
    out.push(items.slice(i, i + BATCH));
  }
  return out;
}

const SELECT =
  "id, status, worker_id, assignment_id, start_at, finish_at, break_minutes, assignments(shift_id, created_at, shifts(starts_at, ends_at), assignment_rates(cost_rules)), jobs(business_id, sites(state)), pay_run_lines(pay_cents, bill_cents)";

/**
 * Hours can start as late as the rostered finish and run at most 16 hours
 * (check_timesheet_hours()), so a shift's hours, as they were or are now,
 * end by its rostered finish plus this, as pay_waits_on_earlier_hours()
 * reads them.
 */
const LONGEST_HOURS_MINUTES = 16 * 60;

/**
 * The local days a correction could put the start of a shift's hours on:
 * from 4 hours before its rostered start to its rostered finish
 * (check_timesheet_hours()), so possibly the week before or after where
 * they are now, as pay_waits_on_earlier_hours() reads them.
 */
export function startDaysWithin(
  shift: { starts_at: string; ends_at: string },
  timeZone: string,
): [string, string] {
  return [
    dateKeyIn(Date.parse(shift.starts_at) - 4 * 60 * 60_000, timeZone),
    dateKeyIn(shift.ends_at, timeZone),
  ];
}

/** Timesheets by id or booking: only payable ones, or any (`anyStatus`). */
async function loadHours(
  client: Client,
  column: "id" | "assignment_id",
  values: readonly string[],
  anyStatus = false,
) {
  const rows = [];
  for (const batch of batches(values)) {
    const query = client.from("timesheets").select(SELECT).in(column, batch);
    const { data, error } = await (anyStatus
      ? query
      : query.in("status", [...PAYABLE_STATUSES]));
    if (error) throw new Error(`Couldn't load hours to cost: ${error.message}`);
    rows.push(...(data ?? []));
  }
  return rows;
}

type Row = Awaited<ReturnType<typeof loadHours>>[number];

/** What a pay run paid for the hours, once it has. */
function paidLine(row: Row) {
  const lines = row.pay_run_lines;
  return (Array.isArray(lines) ? lines[0] : lines) ?? null;
}

/** Hours that left a worker less than the rest between two of their shifts. */
export type WorkerShortRest = ShortRest & { workerId: string };

/**
 * A paid shift that should have paid its worker more, as hours changed
 * after the pay run (Codex focused re-check), and the matter raised for
 * our team. The amounts are what the run paid too little in all, so a
 * second change after back pay was paid gives the whole amount again.
 */
export type Underpaid = {
  flagId: string;
  timesheetId: string;
  assignmentId: string;
  workerId: string;
  /** How much more they're owed, and the business would have been charged. */
  payCents: number;
  billCents: number;
};

function underpaidSummary(item: Pick<Underpaid, "payCents" | "billCents">) {
  const charge =
    item.billCents > 0
      ? ` The business would have been charged ${formatCents(item.billCents)} more, before GST: your call whether to ask for it.`
      : "";
  return `Hours changed after this shift was paid, so it should have paid the worker ${formatCents(item.payCents)} more than the pay run did. Pay what hasn't been paid of it yet as back pay in the next pay ("Fixing an underpayment" in the going-live guide).${charge}`;
}

/**
 * Raises a matter for each paid shift now owed more, or updates the open
 * one as the amount changes; one already raised for the same amount, open
 * or settled, isn't raised again. Gives those raised or changed.
 */
async function raiseUnderpaid(
  client: Client,
  found: readonly (Omit<Underpaid, "flagId"> & { businessId: string | null })[],
): Promise<Underpaid[]> {
  if (found.length === 0) return [];
  const { data: flags, error } = await client
    .from("admin_flags")
    .select("id, assignment_id, status, summary")
    .eq("kind", "underpaid")
    .in(
      "assignment_id",
      found.map((item) => item.assignmentId),
    );
  if (error) throw new Error(`Couldn't check paid hours: ${error.message}`);
  const raised: Underpaid[] = [];
  for (const { businessId, ...item } of found) {
    const summary = underpaidSummary(item);
    const mine = (flags ?? []).filter(
      (flag) => flag.assignment_id === item.assignmentId,
    );
    if (mine.some((flag) => flag.summary === summary)) continue;
    const open = mine.find((flag) => flag.status === "open");
    const { data: flag, error: saveError } = open
      ? await client
          .from("admin_flags")
          .update({ summary })
          .eq("id", open.id)
          .select("id")
          .single()
      : await client
          .from("admin_flags")
          .insert({
            kind: "underpaid",
            worker_id: item.workerId,
            business_id: businessId,
            assignment_id: item.assignmentId,
            summary,
          })
          .select("id")
          .single();
    if (saveError) {
      throw new Error(
        `Couldn't raise paid hours owed more: ${saveError.message}`,
      );
    }
    raised.push({ ...item, flagId: flag.id });
  }
  return raised;
}

/**
 * Works out pay and bill for approved hours (brief §4.8) with the rates
 * kept on each booking, and saves them. A worker's hours with us add up
 * across their week (owner, 02/11/2026): each timesheet counts the hours of
 * shifts booked before it that day and week (src/domain/overtime.ts), so the
 * business whose booking went past a limit is charged the overtime. Costing
 * some hours costs the worker's other unpaid hours that week again too, as
 * theirs may change with them, and their later shifts that the hours, as
 * they were or are now, could leave short of the rest between shifts. Pass
 * hours found not worked too: they cost nothing, but the others change.
 *
 * Rates and costs are admin-only, so `client` holds the service-role key;
 * the server (src/server/timesheets.ts) and the seed script pass on only the
 * result. With no ids, costs whatever is waiting. With the rest between
 * shifts set, it also says where the hours leave a worker less than that
 * from another of their bookings (owner, 16/12/2026), for our team, and pays
 * the later booking's hours at least the card's short rest rate. Paid hours
 * stay as the run paid them, but are worked out again too: where the worker
 * is now owed more, our team is told (`underpaid`).
 */
export async function costTimesheetsWith(
  client: Client,
  settings: HoursSettings & { rest_between_shifts_hours?: number },
  ids?: readonly string[],
): Promise<{
  costed: number;
  shortRests: WorkerShortRest[];
  underpaid: Underpaid[];
}> {
  // When the hours were read: a costing that read them before the one saved
  // is skipped (timesheet_costs_guard()), and one that read them before
  // another of the worker's shifts changed is done again by the timesheets
  // job (timesheets_to_cost(); Codex re-check).
  const costedAt = new Date().toISOString();
  let wanted = ids ? [...new Set(ids)] : null;
  if (!wanted) {
    const { data, error } = await client.rpc("timesheets_to_cost");
    if (error) throw new Error(`Couldn't find hours to cost: ${error.message}`);
    wanted = (data ?? []).map((row) => row.timesheet_id);
  }
  if (wanted.length === 0) return { costed: 0, shortRests: [], underpaid: [] };

  // The hours asked for, whatever their state: hours changed, or found not
  // worked, change the worker's other hours too (Codex targeted re-check).
  const asked = await loadHours(client, "id", wanted, true);
  if (asked.length === 0) return { costed: 0, shortRests: [], underpaid: [] };

  // Every booking of these workers around these weeks: when it was booked,
  // its local day and its hours.
  const starts = asked.flatMap((row) =>
    row.assignments?.shifts
      ? [Date.parse(row.assignments.shifts.starts_at)]
      : [],
  );
  const from = new Date(Math.min(...starts) - 9 * 86_400_000);
  const to = new Date(Math.max(...starts) + 9 * 86_400_000);
  const workerIds = [...new Set(asked.map((row) => row.worker_id))];
  const bookedRows = await loadBookedHours(client, workerIds, from, to);
  const dayOf = new Map<string, string>();
  for (const row of [...bookedRows.values()].flat()) {
    dayOf.set(row.assignment_id, row.day);
  }

  // Where hours leave a worker less than the rest between shifts from
  // another of their bookings (owner, 16/12/2026), once for each later one.
  const restMinutes = Math.round(
    (settings.rest_between_shifts_hours ?? 0) * 60,
  );
  const span = (assignmentId: string, start: string, end: string) => ({
    assignmentId,
    start: new Date(start),
    end: new Date(end),
  });
  const restsAfter = (these: readonly Row[]) =>
    workerIds.flatMap((workerId) =>
      shortRests(
        these
          .filter((row) => row.worker_id === workerId)
          .map((row) => span(row.assignment_id, row.start_at, row.finish_at)),
        (bookedRows.get(workerId) ?? []).map((row) =>
          span(row.assignment_id, row.start_at, row.finish_at),
        ),
        restMinutes,
      ).map((rest) => ({ ...rest, workerId })),
    );

  // The workers' other approved hours in the same weeks, and their later
  // shifts that these hours could leave short of the rest between shifts,
  // as the hours were or are now, even in the next week: a later shift's
  // short rest rate comes and goes with them (Codex targeted re-check).
  // Hours found not worked count as none, so they're in no booking's day.
  // A correction can have moved hours from one week to another (a start
  // can be put 4 hours before the rostered start, up to the rostered
  // finish), so both weeks they could be in (Codex pre-pilot re-check).
  const weeks = new Set(
    asked.flatMap((row) => {
      const zone = zoneOf(row.jobs?.sites?.state);
      const shift = row.assignments?.shifts;
      const days = [
        dayOf.get(row.assignment_id) ?? dateKeyIn(row.start_at, zone),
        ...(shift ? startDaysWithin(shift, zone) : []),
      ];
      return days.map((day) => `${row.worker_id}:${weekStart(day)}`);
    }),
  );
  const later = new Set(
    restsAfter(asked).map((rest) => rest.later.assignmentId),
  );
  for (const row of restMinutes > 0 ? asked : []) {
    const rosteredEnd = row.assignments?.shifts?.ends_at;
    if (!rosteredEnd) continue;
    const after = Date.parse(row.start_at);
    const before =
      Date.parse(rosteredEnd) + (LONGEST_HOURS_MINUTES + restMinutes) * 60_000;
    for (const other of bookedRows.get(row.worker_id) ?? []) {
      const start = Date.parse(other.start_at);
      if (start > after && start < before) later.add(other.assignment_id);
    }
  }
  const peers = [...dayOf.entries()]
    .filter(
      ([assignmentId, day]) =>
        later.has(assignmentId) ||
        [...weeks].some((key) => key.endsWith(weekStart(day))),
    )
    .map(([assignmentId]) => assignmentId);
  const loaded = new Map<string, Row>(
    asked.filter((row) => isPayable(row.status)).map((row) => [row.id, row]),
  );
  for (const row of await loadHours(client, "assignment_id", peers)) {
    const day = dayOf.get(row.assignment_id);
    if (
      later.has(row.assignment_id) ||
      (day && weeks.has(`${row.worker_id}:${weekStart(day)}`))
    ) {
      loaded.set(row.id, row);
    }
  }
  // Paid hours are locked (and their costing, by timesheet_costs_guard()).
  const rows = [...loaded.values()].filter((row) => !paidLine(row));
  const paid = [...loaded.values()].filter((row) => paidLine(row));
  const found = restsAfter(rows);
  const afterShortRest = new Set(found.map((rest) => rest.later.assignmentId));

  const rulesFor = await loadHoursRules(
    client,
    [
      ...[...loaded.values()].flatMap((row) => row.jobs?.sites?.state ?? []),
      ...[...bookedRows.values()].flat().map((row) => row.state),
    ],
    settings,
    { from, to },
  );
  const booked = new Map(
    [...bookedRows].map(([workerId, list]) => [
      workerId,
      list.flatMap((row) => bookedShiftOf(row, rulesFor) ?? []),
    ]),
  );

  const costOf = (row: Row, shortRest: boolean) => {
    const rules = row.assignments?.assignment_rates?.cost_rules as
      CostRules | undefined;
    const hoursRules = rulesFor(row.jobs?.sites?.state ?? "");
    const day = dayOf.get(row.assignment_id);
    if (!rules || !hoursRules || !row.assignments) {
      console.error(`Can't cost timesheet ${row.id}: its rates are missing`);
      return null;
    }
    const earlier = day
      ? hoursBefore(
          {
            shiftId: row.assignments.shift_id,
            bookedAt: row.assignments.created_at,
            day,
          },
          booked.get(row.worker_id) ?? [],
          rules.card,
        )
      : undefined;
    return costTimesheet(
      {
        start: new Date(row.start_at),
        finish: new Date(row.finish_at),
        breakMinutes: row.break_minutes,
      },
      hoursRules,
      rules,
      earlier,
      shortRest,
    );
  };

  const costs = rows.flatMap((row) => {
    const result = costOf(row, afterShortRest.has(row.assignment_id));
    if (!result) return [];
    const { minutes, cost } = result;
    return [
      {
        timesheet_id: row.id,
        start_at: row.start_at,
        finish_at: row.finish_at,
        break_minutes: row.break_minutes,
        minutes_by_type: minutes as unknown as NonNullable<Json>,
        cost: cost as unknown as NonNullable<Json>,
        paid_minutes: cost.paidMinutes,
        pay_cents: cost.payCents,
        on_cost_cents: cost.onCostCents,
        bill_cents: cost.billCents,
        margin_cents: cost.marginCents,
        costed_at: costedAt,
      },
    ];
  });

  // Paid hours as they'd be paid now. Hours changed since the run (a
  // correction moving an earlier booking's hours into its week, say) can
  // mean the worker was owed more, which our team pays as back pay; the
  // issued run never changes (Codex focused re-check). It's raised before
  // the costs are saved, so if it can't be, nothing is, and the timesheets
  // job tries again.
  const paidAfterShortRest = new Set(
    restsAfter([...rows, ...paid]).map((rest) => rest.later.assignmentId),
  );
  const underpaid = await raiseUnderpaid(
    client,
    paid.flatMap((row) => {
      const line = paidLine(row);
      const now = costOf(row, paidAfterShortRest.has(row.assignment_id));
      if (!line || !now || now.cost.payCents <= line.pay_cents) return [];
      return [
        {
          timesheetId: row.id,
          assignmentId: row.assignment_id,
          workerId: row.worker_id,
          businessId: row.jobs?.business_id ?? null,
          payCents: now.cost.payCents - line.pay_cents,
          billCents: Math.max(0, now.cost.billCents - line.bill_cents),
        },
      ];
    }),
  );

  for (const batch of batches(costs)) {
    const { error: saveError } = await client
      .from("timesheet_costs")
      .upsert(batch, { onConflict: "timesheet_id" });
    if (saveError) throw new Error(`Couldn't save costs: ${saveError.message}`);
  }

  return { costed: costs.length, shortRests: found, underpaid };
}
