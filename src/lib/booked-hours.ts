import type { SupabaseClient } from "@supabase/supabase-js";

import type { BookedHours, BookedShift } from "@/domain/overtime";
import {
  STATE_TIME_ZONES,
  type CostRules,
  type HoursRules,
  type StateCode,
} from "@/domain/pay";

import { allRows } from "./supabase/all-rows";
import type { Database } from "./supabase/database.types";

type Client = SupabaseClient<Database>;

/** One of a worker's bookings with its hours, from worker_booked_hours(). */
export type BookedHoursRow =
  Database["public"]["Functions"]["worker_booked_hours"]["Returns"][number];

/** The settings that decide how hours split. */
export type HoursSettings = {
  daily_overtime_after_hours: number;
  /** Absent: no weekly limit. */
  weekly_overtime_after_hours?: number;
  night_hours: { start: string; end: string };
};

/**
 * Every booking of some workers on shifts starting between two times, with
 * its hours (rejected ones count as none), each worker's in the order they
 * were booked. The hours are admin-only, so `client` holds the service-role
 * key.
 */
export async function loadBookedHours(
  client: Client,
  workerIds: readonly string[],
  from: Date,
  to: Date,
): Promise<Map<string, BookedHoursRow[]>> {
  const byWorker = new Map<string, BookedHoursRow[]>();
  if (workerIds.length === 0) return byWorker;
  const rows = await allRows("booked hours", (first, last) =>
    client
      .rpc("worker_booked_hours", {
        p_worker_ids: [...workerIds],
        p_from: from.toISOString(),
        p_to: to.toISOString(),
      })
      .order("booked_at")
      .order("shift_id")
      .order("assignment_id")
      .range(first, last),
  );
  for (const row of rows) {
    const list = byWorker.get(row.worker_id) ?? [];
    list.push(row);
    byWorker.set(row.worker_id, list);
  }
  return byWorker;
}

/**
 * How hours split in each state between two times: its time zone and
 * public holidays, and the settings. Null for a state we don't know.
 */
export async function loadHoursRules(
  client: Client,
  states: readonly string[],
  settings: HoursSettings,
  between: { from: Date; to: Date },
): Promise<(state: string) => HoursRules | null> {
  const known = [...new Set(states)].filter(
    (state): state is StateCode => state in STATE_TIME_ZONES,
  );
  const day = (date: Date, days: number) =>
    new Date(date.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  const { data, error } = known.length
    ? await client
        .from("public_holidays")
        .select("state, date")
        .in("state", known)
        .gte("date", day(between.from, -1))
        .lte("date", day(between.to, 1))
    : { data: [], error: null };
  if (error) throw new Error(`Couldn't load public holidays: ${error.message}`);
  const rules = new Map<string, HoursRules>(
    known.map((state) => [
      state,
      {
        timeZone: STATE_TIME_ZONES[state],
        publicHolidays: new Set(
          (data ?? []).filter((h) => h.state === state).map((h) => h.date),
        ),
        overtimeAfterMinutes: Math.round(
          settings.daily_overtime_after_hours * 60,
        ),
        weeklyOvertimeAfterMinutes:
          settings.weekly_overtime_after_hours === undefined
            ? undefined
            : Math.round(settings.weekly_overtime_after_hours * 60),
        night: settings.night_hours,
      },
    ]),
  );
  return (state) => rules.get(state) ?? null;
}

/** A booking's hours as the overtime check reads them. */
export function bookedHoursOf(row: BookedHoursRow): BookedHours {
  return {
    shiftId: row.shift_id,
    bookedAt: row.booked_at,
    day: row.day,
    minutes: row.minutes,
    dailyLimitMinutes: row.daily_limit,
  };
}

/** A booking's hours as the pay reads them; null in a state we don't know. */
export function bookedShiftOf(
  row: BookedHoursRow,
  rulesFor: (state: string) => HoursRules | null,
): BookedShift | null {
  const rules = rulesFor(row.state);
  if (!rules) return null;
  const costRules = row.cost_rules as CostRules | null;
  return {
    shiftId: row.shift_id,
    bookedAt: row.booked_at,
    day: row.day,
    hours: {
      start: new Date(row.start_at),
      finish: new Date(row.finish_at),
      breakMinutes: row.break_minutes,
    },
    rules,
    card: costRules?.card,
    dailyAllowances: (costRules?.allowances ?? [])
      .filter((allowance) => allowance.when === "each_day")
      .map((allowance) => allowance.name),
  };
}
