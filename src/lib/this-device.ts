import { inNativeApp } from "@/lib/native-app";

/**
 * This browser's or phone's notifications, when someone signs out (Codex
 * re-check). The device stops getting them itself, as the browser's push
 * subscription is cancelled or the app's token deleted, so nothing reaches
 * whoever uses it next even if the server couldn't take it off the account.
 * The sign-out also tells the server which device it was, in case the
 * browser no longer has the cookie that says so. And when someone opens
 * the app, any the device still holds for someone else stop
 * (`checkThisDevice()`; Codex focused re-check).
 */

/** Where PushToggle keeps the demo's stand-in device. */
export const DEMO_PUSH_KEY = "demo-push-endpoint";
/** Where AppPushToggle keeps this phone's token. */
export const APP_PUSH_TOKEN_KEY = "app-push-token";

/** A browser's push endpoint, or a phone's token in the app. */
export type ThisDevice = { web: string } | { app: string };

/** The devices in the cookie or what the sign-out sent: one, or a short list. */
export function devicesIn(value: string | null | undefined): ThisDevice[] {
  if (!value || value.length > 10_000) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return []; // Not ours: nothing to take off.
  }
  const list = Array.isArray(parsed) ? parsed.slice(0, 3) : [parsed];
  return list.flatMap((item): ThisDevice[] => {
    const { app, web } = (item ?? {}) as Partial<
      Record<"web" | "app", unknown>
    >;
    if (typeof app === "string" && app && app.length <= 4096) return [{ app }];
    if (typeof web === "string" && web && web.length <= 1000) return [{ web }];
    return [];
  });
}

function readSaved(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function takeSaved(key: string): string | null {
  const value = readSaved(key);
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Nothing saved to take.
  }
  return value;
}

/** The browser's push subscription, if it has one, without asking for one. */
async function pushSubscription(): Promise<PushSubscription | null> {
  if (!("serviceWorker" in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

async function deleteAppToken() {
  const { registerPlugin } = await import("@capacitor/core");
  await registerPlugin<{ deleteToken(): Promise<void> }>(
    "FirebaseMessaging",
  ).deleteToken();
}

/** Waits for some work, but no more than a couple of seconds. */
async function briefly<T>(work: Promise<T>): Promise<T | undefined> {
  return Promise.race([
    work.catch(() => undefined),
    new Promise<undefined>((resolve) => setTimeout(resolve, 2_500)),
  ]);
}

const CHECKED_KEY = "device-checked";

/**
 * Opening the worker, business or admin area: this browser or phone stops
 * getting anyone else's notifications (Codex focused re-check). The server
 * takes off the account of whoever turned them on any device here that
 * isn't the signed-in person's, as their session can end without signing
 * out, and the device turns its own off. Once a tab for each person; if it
 * can't check now, the next page that loads does.
 */
export async function checkThisDevice(userId: string): Promise<void> {
  try {
    if (window.sessionStorage.getItem(CHECKED_KEY) === userId) return;
  } catch {
    // No session storage: check on every page that loads.
  }
  const found: ThisDevice[] = [];
  const token = readSaved(APP_PUSH_TOKEN_KEY);
  if (token) found.push({ app: token });
  const demo = readSaved(DEMO_PUSH_KEY);
  if (demo) found.push({ web: demo });
  const subscription = inNativeApp() ? null : await briefly(pushSubscription());
  if (subscription) found.push({ web: subscription.endpoint });
  const body = new FormData();
  body.set("device", JSON.stringify(found));
  const response = await fetch("/auth/this-device", { method: "POST", body });
  if (!response.ok) return;
  const { released } = (await response.json()) as { released: unknown };
  for (const device of devicesIn(JSON.stringify(released))) {
    if ("app" in device) {
      // The phone's own token, or one its last sign-out couldn't delete.
      const saved = readSaved(APP_PUSH_TOKEN_KEY);
      if (saved === device.app) takeSaved(APP_PUSH_TOKEN_KEY);
      if (inNativeApp() && (saved === device.app || saved === null)) {
        await briefly(deleteAppToken());
      }
    } else {
      if (readSaved(DEMO_PUSH_KEY) === device.web) takeSaved(DEMO_PUSH_KEY);
      if (subscription?.endpoint === device.web) {
        await briefly(subscription.unsubscribe());
      }
    }
  }
  try {
    window.sessionStorage.setItem(CHECKED_KEY, userId);
  } catch {
    // Checked again on the next page that loads.
  }
}

/**
 * Turns notifications off on this device before signing out, and says
 * which devices they were. Never fails, and gives up after a couple of
 * seconds so signing out doesn't wait long.
 */
export async function turnOffThisDevice(): Promise<ThisDevice[]> {
  const found: ThisDevice[] = [];
  const token = takeSaved(APP_PUSH_TOKEN_KEY);
  if (token) found.push({ app: token });
  const demo = takeSaved(DEMO_PUSH_KEY);
  if (demo) found.push({ web: demo });
  await briefly(
    (async () => {
      if (inNativeApp()) await deleteAppToken();
      else {
        const subscription = await pushSubscription();
        if (subscription) {
          found.push({ web: subscription.endpoint });
          await subscription.unsubscribe();
        }
      }
    })(),
  );
  return found;
}
