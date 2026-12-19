"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { SignOutButton } from "@/components/layout/sign-out-button";
import { Button } from "@/components/ui/button";
import { signedInNow } from "@/lib/signed-in-as";
import { checkThisDevice } from "@/lib/this-device";

/** How often a page that's open checks who's signed in. */
const WATCH_MS = 3_000;

/** Why the page is hidden, or "back" while it reloads for them. */
type Change = "someone else" | "signed out" | "unknown" | "back";

const HEADINGS: Record<Change, string> = {
  "someone else": "Someone else has signed in on this device",
  "signed out": "You've signed out on this device",
  unknown: "We can't tell who's signed in on this device",
  back: "You're signed in again",
};

/**
 * Around the worker, business and admin areas, for phones and computers
 * people share (Codex focused re-check). Opening one turns off any
 * notifications this device still holds for someone else, asked again
 * until it's done (Codex follow-up, 67). And a page loaded for one person
 * stops showing once someone else signs in on the device, on any tab, or
 * they sign out, or it can't tell who's signed in (69): it's hidden at
 * once, so nothing of theirs shows, and reloads for whoever's signed in
 * now. Once they're signed in again, it comes back (70). When it can't
 * tell, they sign out properly and in again (76). Saved clock-ins stay on
 * the device for their worker.
 */
export function SignedInGuard({
  userId,
  children,
}: {
  userId: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [changed, setChanged] = useState<{ to: Change; offline: boolean }>();

  // This device's notifications: checked as the area opens, and again until
  // it's done: once there's signal or the page is looked at, and every so
  // often while it's open, 5 seconds after a failed check, then 15, 45 and
  // so on up to every 5 minutes. A reason to check that comes while a check
  // is under way, like the signal coming back, checks again straight after
  // it (Codex's review of the follow-up, 67).
  useEffect(() => {
    let done = false;
    let stopped = false;
    let busy = false;
    let again = false;
    let failures = 0;
    let timer: number | undefined;
    async function check() {
      if (done || stopped) return;
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      window.clearTimeout(timer);
      do {
        again = false;
        done = await checkThisDevice().catch(() => false);
      } while (!done && again && !stopped);
      busy = false;
      if (!done && !stopped) {
        timer = window.setTimeout(
          check,
          Math.min(5_000 * 3 ** failures++, 300_000),
        );
      }
    }
    const onShow = () => {
      if (document.visibilityState === "visible") void check();
    };
    void check();
    window.addEventListener("online", check);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", onShow);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener("online", check);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [userId]);

  useEffect(() => {
    let live = true;
    async function check() {
      const now = await signedInNow();
      if (now === userId) {
        // Their page again: reloaded fresh with signal, as it was without.
        if (live) {
          setChanged((was) =>
            !was || was.to === "back"
              ? was
              : navigator.onLine
                ? { to: "back", offline: false }
                : undefined,
          );
        }
        return;
      }
      if (now === null || now === undefined) {
        // Once more, a moment later: signing in or out is under way, here
        // or on another tab, or the cookie was read part-way through a
        // change.
        await new Promise((resolve) => setTimeout(resolve, 500));
        if ((await signedInNow()) !== now) return;
      }
      const to: Change =
        now === null
          ? "signed out"
          : now === undefined
            ? "unknown"
            : "someone else";
      const offline = !navigator.onLine;
      if (live) {
        setChanged((was) =>
          was?.to === to && was.offline === offline ? was : { to, offline },
        );
      }
    }
    const onShow = () => {
      if (document.visibilityState === "visible") void check();
    };
    void check();
    const timer = window.setInterval(check, WATCH_MS);
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
    };
  }, [userId]);

  // Someone else's pages, or theirs again, once there's signal to load them.
  useEffect(() => {
    if (changed?.to !== "someone else" && changed?.to !== "back") return;
    const reload = () => window.location.reload();
    if (!changed.offline) {
      reload();
      return;
    }
    window.addEventListener("online", reload);
    return () => window.removeEventListener("online", reload);
  }, [changed]);

  if (!changed) return children;
  const signIn = `/login?next=${encodeURIComponent(pathname)}`;
  const waiting = changed.to === "someone else" || changed.to === "back";
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-6">
      <div className="max-w-sm space-y-3 text-center">
        <h1 className="text-lg font-semibold">{HEADINGS[changed.to]}</h1>
        <p className="text-sm text-muted-foreground">
          {changed.to === "back"
            ? "Loading your page…"
            : `So we've hidden this page.${
                !waiting
                  ? ""
                  : changed.offline
                    ? " Connect to the internet to carry on."
                    : " Loading theirs…"
              }`}
        </p>
        {changed.to === "signed out" ? (
          <Button asChild>
            <Link href={signIn}>Sign in</Link>
          </Button>
        ) : null}
        {/* Signing in alone could bring them straight back here, as our
            server may still know them (Codex's review of the follow-up,
            76), so they sign out properly first. */}
        {changed.to === "unknown" ? (
          <SignOutButton
            prominent
            label="Sign out and sign in again"
            next={signIn}
          />
        ) : null}
      </div>
    </main>
  );
}
