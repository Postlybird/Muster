import "server-only";

import {
  hoursBefore,
  overtimeNote,
  type OvertimeNote,
} from "@/domain/overtime";
import type { CostRules } from "@/domain/pay";
import {
  bookedShiftOf,
  loadBookedHours,
  loadHoursRules,
} from "@/lib/booked-hours";
import { createAdminClient } from "@/lib/supabase/admin";

import { getAllSettings } from "./settings";

/**
 * Overtime from a worker's other shifts with us (owner, 02/11/2026): how
 * much of a shift would be, or is, overtime because of the hours of shifts
 * booked before it that day or week, and what it adds. Shown to the
 * business before it picks someone and on its booked workers, and to the
 * worker on their shift. It reads every worker's bookings and the rates, so
 * it uses the service-role key; callers only get these figures, after
 * checking the person may see the shift.
 */

export type { OvertimeNote };

type Target = {
  key: string;
  workerId: string;
  shiftId: string;
  /** Null for someone not booked yet: all their bookings count. */
  bookedAt: string | null;
  rules: CostRules | null;
};

async function notesFor(targets: Target[]): Promise<Map<string, OvertimeNote>> {
  const notes = new Map<string, OvertimeNote>();
  const priced = targets.filter((target) => target.rules);
  if (priced.length === 0) return notes;
  const admin = createAdminClient();
  const settings = await getAllSettings();

  const { data: shifts, error } = await admin
    .from("shifts")
    .select("id, starts_at, ends_at, break_minutes, jobs(sites(state))")
    .in("id", [...new Set(priced.map((target) => target.shiftId))]);
  if (error) throw new Error(`Couldn't load shifts: ${error.message}`);
  const shiftOf = new Map((shifts ?? []).map((shift) => [shift.id, shift]));
  const starts = (shifts ?? []).map((shift) => Date.parse(shift.starts_at));
  if (starts.length === 0) return notes;

  const from = new Date(Math.min(...starts) - 9 * 86_400_000);
  const to = new Date(Math.max(...starts) + 9 * 86_400_000);
  const bookedRows = await loadBookedHours(
    admin,
    [...new Set(priced.map((target) => target.workerId))],
    from,
    to,
  );
  const rulesFor = await loadHoursRules(
    admin,
    [
      ...(shifts ?? []).flatMap((shift) => shift.jobs?.sites?.state ?? []),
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
  const dayOf = new Map(
    [...bookedRows.values()]
      .flat()
      .map((row) => [`${row.worker_id}:${row.shift_id}`, row.day]),
  );

  for (const target of priced) {
    const shift = shiftOf.get(target.shiftId);
    const hoursRules = rulesFor(shift?.jobs?.sites?.state ?? "");
    if (!shift || !hoursRules) continue;
    const rules = target.rules!;
    const day =
      dayOf.get(`${target.workerId}:${target.shiftId}`) ??
      new Intl.DateTimeFormat("en-CA", {
        timeZone: hoursRules.timeZone,
      }).format(new Date(shift.starts_at));
    const note = overtimeNote(
      {
        start: new Date(shift.starts_at),
        finish: new Date(shift.ends_at),
        breakMinutes: shift.break_minutes,
      },
      hoursRules,
      rules,
      hoursBefore(
        { shiftId: target.shiftId, bookedAt: target.bookedAt, day },
        booked.get(target.workerId) ?? [],
        rules.card,
      ),
    );
    if (note) notes.set(target.key, note);
  }
  return notes;
}

/**
 * For the business before it books: each applicant on each shift they
 * applied for, keyed "worker:shift". The shifts' prices are the ones a
 * booking would keep (shift_pay).
 */
export async function overtimeIfBooked(
  pairs: readonly { workerId: string; shiftId: string }[],
): Promise<Map<string, OvertimeNote>> {
  if (pairs.length === 0) return new Map();
  const { data, error } = await createAdminClient()
    .from("shift_pay")
    .select("shift_id, cost_rules")
    .in("shift_id", [...new Set(pairs.map((pair) => pair.shiftId))]);
  if (error) throw new Error(`Couldn't load shift prices: ${error.message}`);
  const rulesOf = new Map(
    (data ?? []).map((row) => [row.shift_id, row.cost_rules as CostRules]),
  );
  return notesFor(
    pairs.map((pair) => ({
      key: `${pair.workerId}:${pair.shiftId}`,
      workerId: pair.workerId,
      shiftId: pair.shiftId,
      bookedAt: null,
      rules: rulesOf.get(pair.shiftId) ?? null,
    })),
  );
}

/** For bookings already made, keyed by booking (assignment) id. */
export async function overtimeOfBookings(
  assignmentIds: readonly string[],
): Promise<Map<string, OvertimeNote>> {
  if (assignmentIds.length === 0) return new Map();
  const { data, error } = await createAdminClient()
    .from("assignments")
    .select("id, worker_id, shift_id, created_at, assignment_rates(cost_rules)")
    .in("id", [...new Set(assignmentIds)]);
  if (error) throw new Error(`Couldn't load bookings: ${error.message}`);
  return notesFor(
    (data ?? []).map((row) => ({
      key: row.id,
      workerId: row.worker_id,
      shiftId: row.shift_id,
      bookedAt: row.created_at,
      rules:
        (row.assignment_rates?.cost_rules as CostRules | undefined) ?? null,
    })),
  );
}
