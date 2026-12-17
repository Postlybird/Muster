import type { SupabaseClient } from "@supabase/supabase-js";

import { hoursBefore, weekStart } from "@/domain/overtime";
import type { CostRules } from "@/domain/pay";
import { shortRests, type ShortRest } from "@/domain/rest";
import { costTimesheet, PAYABLE_STATUSES } from "@/domain/timesheets";

import {
  bookedShiftOf,
  loadBookedHours,
  loadHoursRules,
  type HoursSettings,
} from "./booked-hours";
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
  "id, worker_id, assignment_id, start_at, finish_at, break_minutes, assignments(shift_id, created_at, shifts(starts_at), assignment_rates(cost_rules)), jobs(sites(state)), pay_run_lines(id)";

async function loadPayable(
  client: Client,
  column: "id" | "assignment_id",
  values: readonly string[],
) {
  const rows = [];
  for (const batch of batches(values)) {
    const { data, error } = await client
      .from("timesheets")
      .select(SELECT)
      .in(column, batch)
      .in("status", [...PAYABLE_STATUSES]);
    if (error) throw new Error(`Couldn't load hours to cost: ${error.message}`);
    rows.push(...(data ?? []));
  }
  return rows;
}

type Row = Awaited<ReturnType<typeof loadPayable>>[number];

/** Hours that left a worker less than the rest between two of their shifts. */
export type WorkerShortRest = ShortRest & { workerId: string };

/**
 * Works out pay and bill for approved hours (brief §4.8) with the rates
 * kept on each booking, and saves them. A worker's hours with us add up
 * across their week (owner, 02/11/2026): each timesheet counts the hours of
 * shifts booked before it that day and week (src/domain/overtime.ts), so the
 * business whose booking went past a limit is charged the overtime. Costing
 * some hours costs the worker's other unpaid hours that week again too, as
 * theirs may change with them.
 *
 * Rates and costs are admin-only, so `client` holds the service-role key;
 * the server (src/server/timesheets.ts) and the seed script pass on only the
 * result. With no ids, costs whatever is waiting. With the rest between
 * shifts set, it also says where the hours leave a worker less than that
 * from another of their bookings (owner, 16/12/2026), for our team, and pays
 * the later booking's hours at least the card's short rest rate.
 */
export async function costTimesheetsWith(
  client: Client,
  settings: HoursSettings & { rest_between_shifts_hours?: number },
  ids?: readonly string[],
): Promise<{ costed: number; shortRests: WorkerShortRest[] }> {
  let wanted = ids ? [...new Set(ids)] : null;
  if (!wanted) {
    const { data, error } = await client.rpc("timesheets_to_cost");
    if (error) throw new Error(`Couldn't find hours to cost: ${error.message}`);
    wanted = (data ?? []).map((row) => row.timesheet_id);
  }
  if (wanted.length === 0) return { costed: 0, shortRests: [] };

  const first = await loadPayable(client, "id", wanted);
  if (first.length === 0) return { costed: 0, shortRests: [] };

  // Every booking of these workers around these weeks: when it was booked,
  // its local day and its hours.
  const starts = first.flatMap((row) =>
    row.assignments?.shifts
      ? [Date.parse(row.assignments.shifts.starts_at)]
      : [],
  );
  const from = new Date(Math.min(...starts) - 9 * 86_400_000);
  const to = new Date(Math.max(...starts) + 9 * 86_400_000);
  const workerIds = [...new Set(first.map((row) => row.worker_id))];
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

  // The workers' other approved hours in the same weeks, and a shift
  // started too soon after these hours, even in the next week, as it's
  // owed the short rest rate.
  const weeks = new Set(
    first.flatMap((row) => {
      const day = dayOf.get(row.assignment_id);
      return day ? [`${row.worker_id}:${weekStart(day)}`] : [];
    }),
  );
  const tooSoon = new Set(
    restsAfter(first).map((rest) => rest.later.assignmentId),
  );
  const peers = [...dayOf.entries()]
    .filter(
      ([assignmentId, day]) =>
        tooSoon.has(assignmentId) ||
        [...weeks].some((key) => key.endsWith(weekStart(day))),
    )
    .map(([assignmentId]) => assignmentId);
  const loaded = new Map<string, Row>(first.map((row) => [row.id, row]));
  for (const row of await loadPayable(client, "assignment_id", peers)) {
    const day = dayOf.get(row.assignment_id);
    if (
      tooSoon.has(row.assignment_id) ||
      (day && weeks.has(`${row.worker_id}:${weekStart(day)}`))
    ) {
      loaded.set(row.id, row);
    }
  }
  // Paid hours are locked.
  const rows = [...loaded.values()].filter((row) =>
    Array.isArray(row.pay_run_lines)
      ? row.pay_run_lines.length === 0
      : !row.pay_run_lines,
  );
  const found = restsAfter(rows);
  const afterShortRest = new Set(found.map((rest) => rest.later.assignmentId));

  const rulesFor = await loadHoursRules(
    client,
    [
      ...rows.flatMap((row) => row.jobs?.sites?.state ?? []),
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

  const costedAt = new Date().toISOString();
  const costs = rows.flatMap((row) => {
    const rules = row.assignments?.assignment_rates?.cost_rules as
      CostRules | undefined;
    const hoursRules = rulesFor(row.jobs?.sites?.state ?? "");
    const day = dayOf.get(row.assignment_id);
    if (!rules || !hoursRules || !row.assignments) {
      console.error(`Can't cost timesheet ${row.id}: its rates are missing`);
      return [];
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
    const { minutes, cost } = costTimesheet(
      {
        start: new Date(row.start_at),
        finish: new Date(row.finish_at),
        breakMinutes: row.break_minutes,
      },
      hoursRules,
      rules,
      earlier,
      afterShortRest.has(row.assignment_id),
    );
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
  for (const batch of batches(costs)) {
    const { error: saveError } = await client
      .from("timesheet_costs")
      .upsert(batch, { onConflict: "timesheet_id" });
    if (saveError) throw new Error(`Couldn't save costs: ${saveError.message}`);
  }

  return { costed: costs.length, shortRests: found };
}
