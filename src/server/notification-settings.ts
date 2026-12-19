import "server-only";

import { cookies } from "next/headers";
import { z } from "zod";

import {
  CATEGORIES_FOR,
  NOTIFICATION_CATEGORIES,
  type Audience,
  type NotificationCategory,
} from "@/config/notifications";
import { readPrefs } from "@/domain/notifications";
import { failure, success, type ActionState } from "@/lib/forms";
import { createClient } from "@/lib/supabase/server";
import { devicesIn, type ThisDevice } from "@/lib/this-device";

import { saveFailed } from "./errors";

/**
 * People choose what they hear about (brief §5: per-user preferences,
 * except critical messages). Saved on their own profile with their own
 * access.
 */

/** The categories someone can turn off: not critical ones, and not urgent call-outs (set with availability). */
export function choosableCategories(
  audience: Audience,
): NotificationCategory[] {
  return CATEGORIES_FOR[audience].filter(
    (category) =>
      !NOTIFICATION_CATEGORIES[category].critical && category !== "urgent_work",
  );
}

export async function saveNotificationPrefs(
  audience: Audience,
  formData: FormData,
): Promise<ActionState> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return failure("Sign in again to change these.");
  const { data: profile } = await supabase
    .from("profiles")
    .select("notification_prefs")
    .eq("id", user.id)
    .single();
  const prefs = readPrefs(profile?.notification_prefs);
  for (const category of choosableCategories(audience)) {
    prefs[category] = formData.get(category) === "on";
  }
  const { error } = await supabase
    .from("profiles")
    .update({ notification_prefs: prefs })
    .eq("id", user.id);
  if (error) return saveFailed(error);
  return success("Saved. We'll send you what you've chosen.");
}

const device = z.object({
  endpoint: z.url().startsWith("https://").max(1000),
  keys: z.object({
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(100),
  }),
});

/** This browser gets push notifications for the signed-in person. */
export async function savePushDevice(
  subscription: unknown,
  userAgent: string | null,
): Promise<ActionState> {
  const parsed = device.safeParse(subscription);
  if (!parsed.success) {
    return failure("This browser didn't give us what push needs.");
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_push_subscription", {
    p_endpoint: parsed.data.endpoint,
    p_p256dh: parsed.data.keys.p256dh,
    p_auth: parsed.data.keys.auth,
    p_user_agent: userAgent?.slice(0, 500) ?? undefined,
  });
  if (error) return saveFailed(error);
  await rememberDevice({ web: parsed.data.endpoint });
  return success("Notifications are on for this device.");
}

/** This browser stops getting them. */
export async function removePushDevice(endpoint: string): Promise<ActionState> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_push_subscription", {
    p_endpoint: endpoint,
  });
  if (error) return saveFailed(error);
  await rememberDevice(null);
  return success("Notifications are off for this device.");
}

const phone = z.object({
  token: z.string().min(20).max(4096),
  platform: z.enum(["ios", "android"]),
});

/** This phone (the app, docs/apps.md) gets notifications for the signed-in person. */
export async function saveAppDevice(
  token: unknown,
  platform: unknown,
): Promise<ActionState> {
  const parsed = phone.safeParse({ token, platform });
  if (!parsed.success) {
    return failure("This phone didn't give us what notifications need.");
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_app_device", {
    p_token: parsed.data.token,
    p_platform: parsed.data.platform,
  });
  if (error) return saveFailed(error);
  await rememberDevice({ app: parsed.data.token });
  return success("Notifications are on for this phone.");
}

/** This phone stops getting them. */
export async function removeAppDevice(token: unknown): Promise<ActionState> {
  if (typeof token !== "string" || token.length > 4096) {
    return failure("That isn't this phone's notifications.");
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_app_device", { p_token: token });
  if (error) return saveFailed(error);
  await rememberDevice(null);
  return success("Notifications are off for this phone.");
}

/**
 * The browser or phone notifications were turned on in, so signing out can
 * take it off the account (Codex review).
 */
const THIS_DEVICE = "notify-device";

async function rememberDevice(device: ThisDevice | null) {
  const store = await cookies();
  if (!device) store.delete(THIS_DEVICE);
  else {
    store.set(THIS_DEVICE, JSON.stringify(device), {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: 400 * 24 * 60 * 60,
    });
  }
}

/**
 * Signing out: this browser or phone stops getting the person's
 * notifications before the session ends, so whoever uses it next doesn't
 * see their messages. The device is the cookie's and any the page sent
 * (`turnOffThisDevice()`), and each removal is tried three times (Codex
 * re-check). Only the signed-in person's own devices can be removed. Says
 * whether there's nothing left that trying again could do. Unless they all
 * went, the cookie stays, and the next person to open the app here takes
 * the device off (`releaseOthersDevices()`), including when the person was
 * signed out already, which no retry changes (Codex focused re-check).
 */
export async function takeThisDeviceOff(sent: string | null): Promise<boolean> {
  const store = await cookies();
  const saved = store.get(THIS_DEVICE)?.value;
  let done = true;
  let removed = true;
  const supabase = await createClient();
  for (const device of uniqueDevices(saved, sent)) {
    for (let attempt = 1; ; attempt++) {
      const { error } =
        "app" in device
          ? await supabase.rpc("remove_app_device", { p_token: device.app })
          : await supabase.rpc("remove_push_subscription", {
              p_endpoint: device.web,
            });
      if (!error) break;
      // Not allowed (signed out already) won't change by trying again.
      if (attempt === 3 || error.code === "42501") {
        console.error("Couldn't take this device off the account", error);
        removed = false;
        if (error.code !== "42501") done = false;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 300));
    }
  }
  if (removed && saved) store.delete(THIS_DEVICE);
  return done;
}

/**
 * Opening the app: this browser or phone stops getting anyone else's
 * notifications (Codex focused re-check). A device stays on the account of
 * whoever turned them on if their session ended without signing out, or
 * signing out couldn't take it off, so the next person here could get
 * their messages. The devices are what the page found (its push
 * subscription, the app's token) and the cookie's; any saved for someone
 * other than the person signed in is taken off their account, which only
 * the device itself can do (`release_device()`). Says which, for the page
 * to turn off too; null if it couldn't check.
 */
export async function releaseOthersDevices(
  sent: string | null,
): Promise<ThisDevice[] | null> {
  const store = await cookies();
  const saved = store.get(THIS_DEVICE)?.value;
  const supabase = await createClient();
  const released: ThisDevice[] = [];
  for (const device of uniqueDevices(saved, sent)) {
    const { data, error } = await supabase.rpc(
      "release_device",
      "app" in device ? { p_token: device.app } : { p_endpoint: device.web },
    );
    if (error) {
      console.error("Couldn't check this device's notifications", error);
      return null;
    }
    if (data) released.push(device);
  }
  // The cookie says which device is theirs: not once it's someone else's.
  const cookieDevice = devicesIn(saved)[0];
  if (
    cookieDevice &&
    released.some((d) => JSON.stringify(d) === JSON.stringify(cookieDevice))
  ) {
    store.delete(THIS_DEVICE);
  }
  return released;
}

/** The devices in the cookie and what the page sent, each once. */
function uniqueDevices(saved: string | undefined, sent: string | null) {
  return new Map(
    [...devicesIn(saved), ...devicesIn(sent)].map((device) => [
      JSON.stringify(device),
      device,
    ]),
  ).values();
}
