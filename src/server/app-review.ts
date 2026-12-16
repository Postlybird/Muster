import "server-only";

import { timingSafeEqual } from "node:crypto";

import { QUICK_START_STEPS } from "@/domain/onboarding";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * The app stores' reviewers sign in with a fixed code (owner, 14/11/2026),
 * the one exception to "no passwords". It works only for one account, named
 * by APP_REVIEW_EMAIL with its 6-digit APP_REVIEW_CODE (the live site's
 * settings, never the code), and only while an admin has switched "Let the
 * app stores' reviewers sign in" on. Ten wrong codes since it was switched
 * on switch it off. The account is a worker we haven't checked, so reviewers
 * can look around but can't apply for shifts or see any business's details.
 */

const SETTING = "app_review_sign_in";
/** Wrong codes, since review sign-in was switched on, that switch it off. */
const MAX_WRONG_CODES = 10;

type ReviewAccount = { email: string; code: string };

/** The reviewers' account, or null when it isn't set up. */
export function reviewAccount(): ReviewAccount | null {
  const email = process.env.APP_REVIEW_EMAIL?.trim().toLowerCase();
  const code = process.env.APP_REVIEW_CODE?.trim();
  if (!email || !code || !/^\d{6}$/.test(code)) return null;
  return { email, code };
}

/**
 * When review sign-in was switched on (`since` is null while it's off), or
 * the error if the setting couldn't be read.
 */
async function switchedOn(
  admin: ReturnType<typeof createAdminClient>,
): Promise<{ ok: true; since: string | null } | { ok: false; error: unknown }> {
  const { data, error } = await admin
    .from("settings")
    .select("value, updated_at")
    .eq("key", SETTING)
    .maybeSingle();
  if (error) return { ok: false, error };
  return { ok: true, since: data?.value === true ? data.updated_at : null };
}

/** Whether this email gets the reviewers' sign-in right now. */
export async function isReviewSignIn(email: string): Promise<boolean> {
  const account = reviewAccount();
  if (!account || email.trim().toLowerCase() !== account.email) return false;
  const switched = await switchedOn(createAdminClient());
  return switched.ok && switched.since !== null;
}

function sameCode(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * What a code typed for the reviewers' account did. "not_review" means it's
 * someone else (or review sign-in is off), so the usual emailed code applies.
 * "closed" means a reviewer deleted the account: saving the setting again
 * opens it. "unavailable" means something failed on our side, which isn't
 * their code's fault, so it isn't counted as a wrong one.
 */
export type ReviewSignIn =
  "not_review" | "signed_in" | "wrong" | "closed" | "unavailable";

/** Logs which step failed, never the code. */
function unavailable(step: string, problem: unknown): "unavailable" {
  console.error(`Review sign-in couldn't ${step}`, problem);
  return "unavailable";
}

/** Checks a code typed for the reviewers' account. */
export async function reviewSignIn(
  email: string,
  code: string,
): Promise<ReviewSignIn> {
  const account = reviewAccount();
  if (!account || email.trim().toLowerCase() !== account.email) {
    return "not_review";
  }
  const admin = createAdminClient();
  const switched = await switchedOn(admin);
  if (!switched.ok) return unavailable("read the setting", switched.error);
  if (!switched.since) return "not_review";

  if (!sameCode(code, account.code)) {
    // A try that can't be counted isn't answered, so the limit holds.
    const { error } = await admin
      .from("app_review_sign_ins")
      .insert({ ok: false });
    if (error) return unavailable("record a wrong code", error);
    const { count, error: countError } = await admin
      .from("app_review_sign_ins")
      .select("id", { count: "exact", head: true })
      .eq("ok", false)
      .gte("created_at", switched.since);
    if (countError) return unavailable("count wrong codes", countError);
    if ((count ?? 0) >= MAX_WRONG_CODES) {
      const { error: offError } = await admin
        .from("settings")
        .update({ value: false, updated_by: null })
        .eq("key", SETTING);
      if (offError) return unavailable("switch itself off", offError);
    }
    return "wrong";
  }

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("closed_at")
    .eq("email", account.email)
    .maybeSingle();
  if (profileError || !profile) {
    return unavailable("find the account", profileError);
  }
  if (profile.closed_at) return "closed";

  const { data: link, error } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: account.email,
  });
  if (error || !link.properties?.hashed_token) {
    return unavailable("make a sign-in link", error);
  }
  const supabase = await createClient();
  const { error: signInError } = await supabase.auth.verifyOtp({
    type: "email",
    token_hash: link.properties.hashed_token,
  });
  if (signInError?.code === "user_banned") return "closed";
  if (signInError) return unavailable("sign in", signInError);
  const { error: recordError } = await admin
    .from("app_review_sign_ins")
    .insert({ ok: true });
  if (recordError) {
    console.error("Couldn't record a review sign-in", recordError);
  }
  return "signed_in";
}

/** Somewhere in Sydney with work nearby, for the shifts near them. */
const REVIEW_HOME = {
  home_suburb: "Parramatta",
  home_postcode: "2150",
  home_state: "NSW",
  home_lat: -33.815,
  home_lng: 151.0011,
  travel_radius_km: 30,
};
/**
 * A Sydney landline from the range the regulator keeps for examples: nobody
 * gets texts, and no demo worker shares it (the example mobiles all have
 * one each).
 */
const REVIEW_MOBILE = "+61255509999";
const ANY_TIME = { start_time: "00:00", end_time: "23:59" };

/**
 * Gets the reviewers' account ready when review sign-in is switched on: made
 * if it's new, opened again if a reviewer deleted it, and through the quick
 * sign-up (suburb, distance, every work type, any time), so reviewers land on
 * the home screen with shifts near them. It stays unchecked. Every step is
 * checked, it says which one failed, and it's safe to run again.
 */
export async function prepareReviewAccount(): Promise<
  { ok: true } | { ok: false; error: string }
> {
  const account = reviewAccount();
  if (!account) {
    return {
      ok: false,
      error:
        "The reviewers' account isn't set up yet: it needs APP_REVIEW_EMAIL and a 6-digit APP_REVIEW_CODE in the hosting settings.",
    };
  }
  const failed = (step: string, problem: unknown) => {
    console.error(
      `Couldn't get the reviewers' account ready: ${step}`,
      problem,
    );
    return {
      ok: false as const,
      error: `Couldn't get the reviewers' account ready (${step}).`,
    };
  };
  const admin = createAdminClient();

  const found = await admin
    .from("profiles")
    .select("id, role")
    .eq("email", account.email)
    .maybeSingle();
  if (found.error) return failed("finding the account", found.error);
  let profile = found.data;
  if (!profile) {
    const { data: created, error } = await admin.auth.admin.createUser({
      email: account.email,
      email_confirm: true,
      user_metadata: { signup_role: "worker" },
    });
    if (error || !created.user) return failed("making the account", error);
    const made = await admin
      .from("profiles")
      .select("id, role")
      .eq("id", created.user.id)
      .maybeSingle();
    if (made.error || !made.data) {
      return failed("finding the new account", made.error);
    }
    profile = made.data;
  }
  if (profile.role !== "worker") {
    return {
      ok: false,
      error:
        "APP_REVIEW_EMAIL belongs to an account that isn't a worker. Choose another email for the reviewers.",
    };
  }

  // A reviewer may have tried Delete my account last time.
  const unblocked = await admin.auth.admin.updateUserById(profile.id, {
    ban_duration: "none",
  });
  if (unblocked.error) return failed("letting it sign in", unblocked.error);
  const opened = await admin
    .from("profiles")
    .update({
      full_name: "App Reviewer",
      phone: REVIEW_MOBILE,
      closed_at: null,
      archived_at: null,
    })
    .eq("id", profile.id);
  if (opened.error) return failed("opening the account", opened.error);

  const { data: worker, error: workerError } = await admin
    .from("workers")
    .select("id, status, onboarding_steps")
    .eq("profile_id", profile.id)
    .maybeSingle();
  if (workerError || !worker) return failed("finding the worker", workerError);
  const signedUp = await admin
    .from("workers")
    .update({
      ...REVIEW_HOME,
      legal_first_name: "App",
      legal_last_name: "Reviewer",
      archived_at: null,
      status:
        worker.status === "offboarded" || worker.status === "active"
          ? "draft"
          : worker.status,
      status_reason: null,
      onboarding_steps: [
        ...new Set([...worker.onboarding_steps, ...QUICK_START_STEPS]),
      ],
    })
    .eq("id", worker.id);
  if (signedUp.error) return failed("the quick sign-up", signedUp.error);

  const { data: categories, error: categoriesError } = await admin
    .from("categories")
    .select("id")
    .eq("active", true)
    .is("archived_at", null);
  if (categoriesError) return failed("reading work types", categoriesError);
  if (categories.length > 0) {
    const chosen = await admin.from("worker_categories").upsert(
      categories.map((category) => ({
        worker_id: worker.id,
        category_id: category.id,
      })),
      { onConflict: "worker_id,category_id", ignoreDuplicates: true },
    );
    if (chosen.error) return failed("choosing work types", chosen.error);
  }
  const available = await admin.from("availability_weekly").upsert(
    [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      worker_id: worker.id,
      weekday,
      ...ANY_TIME,
    })),
    { onConflict: "worker_id,weekday" },
  );
  if (available.error) return failed("availability", available.error);
  return { ok: true };
}
