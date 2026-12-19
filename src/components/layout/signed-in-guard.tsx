"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { signedInNow } from "@/lib/signed-in-as";
import { checkThisDevice } from "@/lib/this-device";

/** How often a page that's open checks who's signed in. */
const WATCH_MS = 3_000;

/**
 * Around the worker, business and admin areas, for phones and computers
 * people share (Codex focused re-check). Opening one turns off any
 * notifications this device still holds for someone else. And a page
 * loaded for one person stops showing once someone else signs in on the
 * device, on any tab, or they sign out: it's hidden at once, so nothing
 * of theirs shows, and reloads for whoever's signed in now. Saved
 * clock-ins stay on the device for their worker.
 */
export function SignedInGuard({
  userId,
  children,
}: {
  userId: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [changed, setChanged] = useState<{
    to: "someone else" | "signed out";
    offline: boolean;
  }>();

  useEffect(() => {
    checkThisDevice(userId).catch(() => undefined);
  }, [userId]);

  useEffect(() => {
    let live = true;
    async function check() {
      const now = await signedInNow();
      if (now === undefined || now === userId) return;
      if (now === null) {
        // Once more, a moment later: signing out on this page is under way,
        // or someone signed out on another tab.
        await new Promise((resolve) => setTimeout(resolve, 500));
        if ((await signedInNow()) !== null) return;
      }
      if (live) {
        setChanged({
          to: now === null ? "signed out" : "someone else",
          offline: !navigator.onLine,
        });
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

  // Someone else's pages, once there's a connection to load them.
  useEffect(() => {
    if (changed?.to !== "someone else") return;
    const reload = () => window.location.reload();
    if (!changed.offline) {
      reload();
      return;
    }
    window.addEventListener("online", reload);
    return () => window.removeEventListener("online", reload);
  }, [changed]);

  if (!changed) return children;
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-6">
      <div className="max-w-sm space-y-3 text-center">
        <h1 className="text-lg font-semibold">
          {changed.to === "someone else"
            ? "Someone else has signed in on this device"
            : "You've signed out on this device"}
        </h1>
        <p className="text-sm text-muted-foreground">
          So we&apos;ve hidden this page.{" "}
          {changed.to === "signed out"
            ? null
            : changed.offline
              ? "Connect to the internet to carry on."
              : "Loading theirs…"}
        </p>
        {changed.to === "signed out" ? (
          <Button asChild>
            <Link href={`/login?next=${encodeURIComponent(pathname)}`}>
              Sign in
            </Link>
          </Button>
        ) : null}
      </div>
    </main>
  );
}
