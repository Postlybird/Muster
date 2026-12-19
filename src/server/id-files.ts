import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Deleting ID files (Audit 05). ID images, selfies, citizenship evidence and
 * police certificates go once our team has checked them, a closed account's
 * photos and ID files once it's closed, uploads never saved and photos a
 * worker has replaced a day after upload (Codex focused re-check), and an
 * unfinished sign-up's ID files 90 days after upload (owner, 16/12/2026).
 * `id_files_to_delete()` says which are due; they're deleted through
 * Storage, then `finish_id_file_deletions()` takes them off their records.
 * Anything that couldn't be deleted is tried again by the hourly compliance
 * job, and the dashboard shows what's still waiting. Uses the service role,
 * as it deletes from workers' folders.
 */

/** The kinds of ID file, by the start of their names (`uploadPath()`). */
export type IdFileKind = "id-document" | "selfie" | "citizenship" | "ticket";

/** Paths per Storage request. */
const BATCH = 100;

export type IdFileDeletion = {
  deleted: number;
  /**
   * Files still due (of the kinds asked about, if any): 0 when everything
   * went, null when we couldn't check.
   */
  left: number | null;
};

/**
 * Deletes the ID files that are due, for every worker or one. `kinds` are
 * what our team has just checked: every file of those kinds goes now,
 * unless a check is waiting for it.
 */
export async function deleteDueIdFiles(
  options: { workerId?: string; kinds?: IdFileKind[] } = {},
): Promise<IdFileDeletion> {
  const admin = createAdminClient();
  const args = { p_worker_id: options.workerId, p_kinds: options.kinds ?? [] };
  const due = await admin.rpc("id_files_to_delete", args);
  if (due.error) {
    console.error(`Couldn't list the ID files to delete: ${due.error.message}`);
    return { deleted: 0, left: null };
  }

  let deleted = 0;
  for (const bucket of new Set(due.data.map((file) => file.bucket))) {
    const paths = due.data
      .filter((file) => file.bucket === bucket)
      .map((file) => file.path);
    for (let i = 0; i < paths.length; i += BATCH) {
      const { data, error } = await admin.storage
        .from(bucket)
        .remove(paths.slice(i, i + BATCH));
      if (error) {
        console.error(
          `Couldn't delete ID files from ${bucket}: ${error.message}`,
        );
      } else {
        deleted += data.length;
      }
    }
  }

  const finish = await admin.rpc("finish_id_file_deletions", {
    p_worker_id: options.workerId,
  });
  if (finish.error) {
    console.error(`Couldn't record deleted ID files: ${finish.error.message}`);
  }
  if (due.data.length === 0) return { deleted, left: 0 };

  const after = await admin.rpc("id_files_to_delete", args);
  if (after.error) {
    console.error(`Couldn't check the ID files left: ${after.error.message}`);
    return { deleted, left: null };
  }
  const kinds = options.kinds;
  return {
    deleted,
    left: after.data.filter(
      (file) =>
        !kinds ||
        kinds.some((kind) =>
          (file.path.split("/")[1] ?? "").startsWith(`${kind}-`),
        ),
    ).length,
  };
}
