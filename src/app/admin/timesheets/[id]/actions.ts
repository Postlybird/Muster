"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireAdmin } from "@/lib/auth";
import { failure, type ActionState } from "@/lib/forms";
import { createClient } from "@/lib/supabase/server";
import { hoursFromForm, type ShiftDay } from "@/lib/timesheets";
import { saveFailed } from "@/server/errors";
import { refreshReliability } from "@/server/reliability";
import { notifyResolved } from "@/server/timesheet-notices";
import { costChangedTimesheets } from "@/server/timesheets";

/**
 * Settles a query (brief §4.6): the hours to pay and bill, or none. Both
 * sides are told, once the decision is saved, whatever happens after
 * (Codex re-check), and the queues page says who couldn't be, for our
 * team to tell them (Codex focused re-check).
 */
export async function resolveTimesheet(
  id: string,
  day: ShiftDay,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();
  const worked = formData.get("outcome") !== "not_worked";
  const resolution = String(formData.get("note") ?? "").trim();
  if (!resolution) {
    return failure("Check the highlighted fields.", {
      note: ["Say what was decided, for both sides"],
    });
  }
  let hours = null;
  if (worked) {
    const parsed = hoursFromForm(formData, day, { noteRequired: false });
    if (!parsed.ok) return parsed.state;
    hours = parsed.hours;
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("resolve_timesheet", {
    p_id: id,
    p_worked: worked,
    p_resolution: resolution,
    p_start: hours?.start.toISOString(),
    p_finish: hours?.finish.toISOString(),
    p_break_minutes: hours?.breakMinutes,
  });
  if (error) {
    return error.code === "23514"
      ? failure(`${error.message}.`)
      : saveFailed(error);
  }
  // Hours found not worked cost nothing, but the worker's other hours can
  // change with them (Codex targeted re-check).
  await costChangedTimesheets([id]);
  const untold = await notifyResolved(id);
  try {
    const { data: sheet } = await supabase
      .from("timesheets")
      .select("worker_id")
      .eq("id", id)
      .maybeSingle();
    if (sheet) await refreshReliability([sheet.worker_id]);
  } catch (error) {
    // Logged, so the queues page still says who wasn't told (Codex
    // follow-up, 71); their next booking or hours change catches it up.
    console.error(`Couldn't refresh reliability after settling ${id}`, error);
  }
  revalidatePath("/admin/queues");
  revalidatePath(`/admin/timesheets/${id}`);
  redirect(
    untold.length
      ? `/admin/queues?resolved=1&untold=${untold.join(",")}`
      : "/admin/queues?resolved=1",
  );
}
