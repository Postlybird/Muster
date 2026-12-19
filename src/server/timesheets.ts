import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { costTimesheetsWith } from "@/lib/timesheet-costing";

import { refreshReliability } from "./reliability";
import { getAllSettings } from "./settings";
import {
  flagShortRests,
  notifyAutoApproved,
  notifyTimesheetsReady,
  notifyUnderpaid,
} from "./timesheet-notices";

/**
 * Works out pay and bill for approved hours (brief §4.8) with the rates
 * kept on each booking. Rates and costs are admin-only, so this uses the
 * service-role key; workers and businesses see only their side, through
 * my_timesheets() and business_timesheets(). With no ids, costs whatever
 * is waiting. Hours that left a worker less than the rest between shifts,
 * and paid hours the worker is now owed more for, go to our team.
 */
export async function costTimesheets(ids?: readonly string[]) {
  const settings = await getAllSettings();
  const { costed, shortRests, underpaid } = await costTimesheetsWith(
    createAdminClient(),
    settings,
    ids,
  );
  await notifyUnderpaid(underpaid);
  await flagShortRests(shortRests, settings.rest_between_shifts_hours);
  return { costed };
}

/**
 * Costs hours someone has just approved, changed, entered or settled. The
 * change is saved already, so if costing fails, the caller still tells
 * people, and the timesheets job costs them again (timesheets_to_cost();
 * Codex re-check).
 */
export async function costChangedTimesheets(ids: readonly string[]) {
  try {
    await costTimesheets(ids);
  } catch (error) {
    console.error("Couldn't cost hours just changed; the job will", error);
  }
}

/**
 * The timesheets job, run on a schedule like the reminders: timesheets
 * for anyone who didn't clock out, the "ready to approve" emails, hours
 * nobody approved in time (brief §4.6), then costing.
 */
export async function runTimesheets() {
  const admin = createAdminClient();
  const { data: recorded, error } = await admin.rpc(
    "record_missing_timesheets",
  );
  if (error) throw new Error(`Couldn't record timesheets: ${error.message}`);
  const { data: approved, error: approveError } = await admin.rpc(
    "auto_approve_timesheets",
  );
  if (approveError) {
    throw new Error(`Couldn't approve timesheets: ${approveError.message}`);
  }
  const ready = await notifyTimesheetsReady();
  await notifyAutoApproved((approved ?? []).map((row) => row.timesheet_id));
  const { costed } = await costTimesheets();
  await refreshReliability((recorded ?? []).map((row) => row.worker_id));
  return {
    recorded: (recorded ?? []).length,
    ready,
    autoApproved: (approved ?? []).length,
    costed,
  };
}
