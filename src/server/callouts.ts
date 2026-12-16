import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

import { notifyCalloutUnfilled } from "./booking-notices";

/**
 * Call-outs nobody has accepted after the wait (a setting: 20 minutes to
 * start): the business and our team hear once each. Run on a schedule. One
 * whose messages couldn't all be made is flagged again next time (Audit
 * 04).
 */
export async function checkCallouts() {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("flag_unfilled_callouts");
  if (error) throw new Error(`Couldn't check call-outs: ${error.message}`);
  for (const row of data ?? []) {
    if (
      !(await notifyCalloutUnfilled(row.job_id, row.waited_minutes, row.reach))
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
  return { flagged: (data ?? []).length };
}
