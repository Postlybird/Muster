import { inNativeApp } from "@/lib/native-app";

/**
 * This browser's or phone's notifications, when someone signs out (Codex
 * re-check). The device stops getting them itself, as the browser's push
 * subscription is cancelled or the app's token deleted, so nothing reaches
 * whoever uses it next even if the server couldn't take it off the account.
 * The sign-out also tells the server which device it was, in case the
 * browser no longer has the cookie that says so.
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

function takeSaved(key: string): string | null {
  try {
    const value = window.localStorage.getItem(key);
    window.localStorage.removeItem(key);
    return value;
  } catch {
    return null;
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
  const work = (async () => {
    if (inNativeApp()) {
      const { registerPlugin } = await import("@capacitor/core");
      await registerPlugin<{ deleteToken(): Promise<void> }>(
        "FirebaseMessaging",
      ).deleteToken();
    } else if ("serviceWorker" in navigator) {
      const registration = await navigator.serviceWorker.getRegistration();
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        found.push({ web: subscription.endpoint });
        await subscription.unsubscribe();
      }
    }
  })().catch(() => undefined);
  await Promise.race([
    work,
    new Promise((resolve) => setTimeout(resolve, 2_500)),
  ]);
  return found;
}
