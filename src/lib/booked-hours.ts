import type { SupabaseClient } from "@supabase/supabase-js";

import type { BookedHours } from "@/domain/overtime";

import { allRows } from "./supabase/all-rows";
import type { Database } from "./supabase/database.types";

type Client = SupabaseClient<Database>;

/** One of a worker's bookings with its hours, from worker_booked_hours(). */
export type BookedHoursRow =
  Database["public"]["Functions"]["worker_booked_hours"]["Returns"][number];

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
