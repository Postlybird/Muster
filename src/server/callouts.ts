import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

import { notifyCalloutUnfilled } from "./booking-notices";
import { offerOpenCallouts } from "./matching";

/**
 * Every five minutes: open call-outs are offered to anyone who could take
 * them and hasn't been told (Audit 05). Then call-outs nobody has accepted
 * after the wait (a setting: 20 minutes to start): the business and our
 * team hear once each. One whose messages couldn't all be made is flagged
 * again next time (Audit 04).
 */
export async function checkCallouts() {
  let offered: number | null = null;
  try {
    offered = await offerOpenCallouts();
  } catch (error) {
    console.error("Couldn't offer call-outs again", error);
  }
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
  return { offered, flagged: (data ?? []).length };
}
