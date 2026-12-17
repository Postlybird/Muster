"use server";

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth";
import { failure, success, type ActionState } from "@/lib/forms";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAccess } from "@/server/audit";

/**
 * Removes another admin's authenticator app so they can set it up again.
 * Only our record says which admin did it (the app lives in Supabase's
 * sign-in system), so "Reset started" is written first, and if it can't
 * be, nothing changes (audit 03); then "Reset finished" or "Reset didn't
 * finish" (Audit 05).
 */
export async function resetAuthenticator(
  profileId: string,
): Promise<ActionState> {
  const me = await requireAdmin();
  if (profileId === me.id) {
    return failure("Ask another admin to reset your own authenticator app.");
  }
  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("role")
    .eq("id", profileId)
    .maybeSingle();
  if (profile?.role !== "admin") return failure("That person isn't an admin.");

  const { data, error } = await admin.auth.admin.mfa.listFactors({
    userId: profileId,
  });
  if (error) return failure("Couldn't load their authenticator app.");
  const factors = data.factors.length;
  const recorded = await logAccess(
    "reset_authenticator",
    "auth.mfa_factors",
    profileId,
    profileId,
    { factors },
  );
  if (!recorded) {
    return failure(
      "We couldn't record the reset, so nothing was changed. Try again in a moment.",
    );
  }
  for (const [removed, factor] of data.factors.entries()) {
    const { error: deleteError } = await admin.auth.admin.mfa.deleteFactor({
      id: factor.id,
      userId: profileId,
    });
    if (deleteError) {
      // The history says it didn't finish, and how far it got.
      await logAccess(
        "reset_authenticator_failed",
        "auth.mfa_factors",
        profileId,
        profileId,
        { factors, removed },
      );
      revalidatePath("/admin/team");
      return failure("Couldn't reset it. Please try again.");
    }
  }
  const finished = await logAccess(
    "reset_authenticator_finished",
    "auth.mfa_factors",
    profileId,
    profileId,
    { factors },
  );
  revalidatePath("/admin/team");
  return success(
    finished
      ? "Reset. They'll set up their app again next time they sign in."
      : "Reset. They'll set up their app again next time they sign in. We couldn't record that it finished, so the history only says it started.",
  );
}
