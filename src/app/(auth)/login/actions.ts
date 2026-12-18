"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { isDemoEmail } from "@/config/demo";
import { signedInHere } from "@/lib/auth";
import { isDemoMode } from "@/lib/env";
import { safeNextPath } from "@/lib/redirects";
import { roleHome, signupRoleFor } from "@/lib/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { CLOSED_ACCOUNT_MESSAGE } from "@/server/accounts";
import { isReviewSignIn, reviewSignIn } from "@/server/app-review";
import { cleanEmail, sendEmailCode } from "@/server/email-codes";
import { takeThisDeviceOff } from "@/server/notification-settings";

/** Everyone signs in with an email address (owner, 31/10/2026). */
export type LoginMethod = "email";

export type SendCodeResult =
  | { ok: true; method: LoginMethod; destination: string }
  | { ok: false; error: string };

export type VerifyCodeResult =
  | { ok: false; error: string }
  /** Someone else is signed in here: send this device's notifications. */
  | { ok: false; someoneElse: true };

const sendCodeSchema = z.object({
  method: z.literal("email"),
  value: z.string().trim().min(1).max(254),
  as: z.enum(["worker", "business"]).optional(),
  next: z.string().max(500).optional(),
  captchaToken: z.string().max(4096).optional(),
});

const verifyCodeSchema = z.object({
  method: z.literal("email"),
  destination: z.string().trim().min(1).max(254),
  code: z.string().trim(),
  next: z.string().max(500).optional(),
  /** This device's notifications, which it turned off (`turnOffThisDevice()`). */
  device: z.string().max(10_000).optional(),
});

const UNAVAILABLE = "We couldn't sign you in just now. Try again in a minute.";

/** What the app stores' reviewers are told when their code doesn't sign in. */
const REVIEW_ERRORS = {
  wrong: "That code didn't work. Check it and try again.",
  closed: CLOSED_ACCOUNT_MESSAGE,
  unavailable: UNAVAILABLE,
} as const;

/** Step 1: email a 6-digit sign-in code and link. */
export async function sendCode(
  input: z.input<typeof sendCodeSchema>,
): Promise<SendCodeResult> {
  const parsed = sendCodeSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Enter your email address." };
  }
  const { method, value, as, next, captchaToken } = parsed.data;
  const email = cleanEmail(value);
  if (!email) {
    return {
      ok: false,
      error: "Enter an email address, like name@example.com.",
    };
  }
  // The app stores' reviewers type their fixed code instead.
  if (await isReviewSignIn(email)) {
    return { ok: true, method, destination: email };
  }
  const result = await sendEmailCode({
    email,
    data: { signup_role: signupRoleFor(as) },
    next,
    captchaToken,
  });
  return result.ok ? { ok: true, method, destination: email } : result;
}

/** Step 2: check the code. On success, redirects to the user's area. */
export async function verifyCode(
  input: z.input<typeof verifyCodeSchema>,
): Promise<VerifyCodeResult> {
  const parsed = verifyCodeSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Enter the 6-digit code." };
  }
  const { destination, next, device } = parsed.data;
  const code = parsed.data.code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) {
    return { ok: false, error: "Enter the 6-digit code." };
  }

  // Someone else is signed in on this device, on a page opened before they
  // signed in, say. As signing out does, this browser or phone first turns
  // their notifications off itself (`someoneElse`, then `device`), the
  // server takes it off their account, and they're signed out here, before
  // the code is used (Codex pre-pilot re-check).
  const here = await signedInHere();
  if (here === "unknown") return { ok: false, error: UNAVAILABLE };
  if (here && here.email !== destination.toLowerCase()) {
    if (device === undefined) return { ok: false, someoneElse: true };
    if (!(await takeThisDeviceOff(device))) {
      return { ok: false, error: UNAVAILABLE };
    }
    await (await createClient()).auth.signOut({ scope: "local" });
  }

  const review = await reviewSignIn(destination, code);
  if (review === "signed_in") redirect(roleHome.worker);
  if (review !== "not_review") {
    return { ok: false, error: REVIEW_ERRORS[review] };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({
    email: destination,
    token: code,
    type: "email",
  });

  if (error?.code === "user_banned") {
    return { ok: false, error: CLOSED_ACCOUNT_MESSAGE };
  }
  if (error || !data.user) {
    return {
      ok: false,
      error:
        "That code didn't work. It may have expired. Check it, or send a new code.",
    };
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, closed_at")
    .eq("id", data.user.id)
    .single();
  // Deleted accounts stay out, even if blocking sign-in didn't take.
  if (profile?.closed_at) {
    await supabase.auth.signOut();
    return { ok: false, error: CLOSED_ACCOUNT_MESSAGE };
  }

  redirect(safeNextPath(next, profile ? roleHome[profile.role] : "/"));
}

/** Demo mode only: sign in as a seeded demo account without a code. */
export async function demoSignIn(profileId: string): Promise<void> {
  if (!isDemoMode()) {
    throw new Error("Demo sign-in is turned off.");
  }

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("email, role")
    .eq("id", profileId)
    .maybeSingle();

  if (!profile || !isDemoEmail(profile.email)) {
    throw new Error("Only seeded demo accounts can be used with Sign in as.");
  }

  const { data: link, error: linkError } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: profile.email!,
  });
  if (linkError || !link.properties?.hashed_token) {
    throw new Error("Couldn't start the demo session.");
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({
    type: "email",
    token_hash: link.properties.hashed_token,
  });
  if (error) {
    throw new Error("Couldn't start the demo session.");
  }

  redirect(roleHome[profile.role]);
}
