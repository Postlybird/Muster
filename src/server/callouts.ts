import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

import { notifyCalloutUnfilled, sendMissedJobEmails } from "./booking-notices";
import { offerOpenCallouts, priceUnpricedWork } from "./matching";

/**
 * Every five minutes: ordinary work that matching missed when it was posted
 * is priced, so it can be booked (Codex review), and open call-outs are
 * offered to anyone who could take them and hasn't been told (Audit 05).
 * A business's first-applicant or all-booked email that couldn't be saved
 * at the time goes now (Codex re-check). Then call-outs nobody has
 * accepted after the wait (a setting: 20 minutes to start), or 10 minutes
 * before they start if that's sooner (Codex review): the business and our
 * team hear once each. One whose messages couldn't all be made is flagged
 * again next time (Audit 04).
 */
export async function checkCallouts() {
  let priced: number | null = null;
  try {
    priced = await priceUnpricedWork();
  } catch (error) {
    console.error("Couldn't price posted work", error);
  }
  let offered: number | null = null;
  try {
    offered = await offerOpenCallouts();
  } catch (error) {
    console.error("Couldn't offer call-outs again", error);
  }
  let emailed: number | null = null;
  try {
    emailed = await sendMissedJobEmails();
  } catch (error) {
    console.error("Couldn't send the emails due about jobs", error);
  }
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("flag_unfilled_callouts");
  if (error) throw new Error(`Couldn't check call-outs: ${error.message}`);
  for (const row of data ?? []) {
    if (
      !(await notifyCalloutUnfilled(
        row.job_id,
        row.shift_id,
        row.waited_minutes,
        row.reach,
      ))
    ) {
      const { error: undone } = await admin
        .from("jobs")
        .update({ callout_alerted_at: null })
        .eq("id", row.job_id);
      if (undone) {
        console.error(`Couldn't flag call-out ${row.job_id} again`, undone);
      }
    }
  }
  return { priced, offered, emailed, flagged: (data ?? []).length };
}
