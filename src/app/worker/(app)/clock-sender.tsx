"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  CLOCK_NAMES,
  RETRY_MS,
  queueSnapshot,
  savedBy,
  sendSaved,
  subscribe,
} from "@/lib/clock-queue";

import { clockShift, type ClockResult } from "./shifts/[id]/actions";

function report(result: ClockResult) {
  if (result.status === "error") toast.error(result.message);
  else if (result.status === "success") toast.success(result.message);
}

/**
 * Sends the worker's saved clock-ins and clock-outs from any page of the
 * worker app: when one is saved, once there's a connection again, and
 * every 30 seconds while any wait (Codex re-check). One the server wants a
 * reason for waits for the worker, and this says so on every other page.
 * If someone else has signed in since the page loaded, it refreshes, so
 * theirs are sent instead and this worker's wait for them.
 */
export function ClockSender({ userId }: { userId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const queued = useSyncExternalStore(subscribe, queueSnapshot, () => "[]");
  const mine = useMemo(() => savedBy(queued, userId), [queued, userId]);
  const waiting = mine.some((item) => !item.needsReason);

  const run = useCallback(() => {
    void sendSaved(userId, clockShift, report)
      .then((refresh) => {
        if (refresh) router.refresh();
      })
      .catch(() => undefined);
  }, [userId, router]);

  useEffect(() => {
    if (!waiting) return;
    run();
    const timer = window.setInterval(run, RETRY_MS);
    window.addEventListener("online", run);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", run);
    };
    // Again whenever what's saved changes.
  }, [waiting, queued, run]);

  const asking = mine.find((item) => item.needsReason);
  const page = `/worker/shifts/${asking?.jobId}`;
  if (!asking || pathname === page) return null;
  return (
    <Alert variant="warning" className="mb-4">
      <AlertDescription>
        Your {CLOCK_NAMES[asking.kind]} is saved on your phone, but needs a
        reason before we can send it.{" "}
        <Link href={page} className="font-medium underline underline-offset-4">
          Open the shift
        </Link>
      </AlertDescription>
    </Alert>
  );
}
