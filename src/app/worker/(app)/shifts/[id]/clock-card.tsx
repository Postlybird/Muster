"use client";

import { Loader2, MapPin } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatTime } from "@/lib/format";
import { currentFix } from "@/lib/phone-location";

import { clockShift, type ClockInput, type ClockResult } from "./actions";

type Queued = ClockInput & {
  jobId: string;
  assignmentId: string;
  /** The server wants a reason: no location, or away from the site. */
  needsReason?: boolean;
};

const QUEUE_KEY = "clock-queue";

// Clock-ins and clock-outs waiting for a signal live in the phone's
// storage, read through a tiny store so the card shows them straight away.
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function queueSnapshot(): string {
  try {
    return localStorage.getItem(QUEUE_KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

function readQueue(): Queued[] {
  try {
    return JSON.parse(queueSnapshot()) as Queued[];
  } catch {
    return [];
  }
}

function writeQueue(items: Queued[]) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
  } catch {
    // Private browsing: nothing can wait, but sending still works.
  }
  for (const listener of listeners) listener();
}

/** Changes a saved clock-in or clock-out, or takes it off the phone (null). */
function replaceSaved(item: Queued, by: Queued | null) {
  writeQueue(
    readQueue().flatMap((other) =>
      other.assignmentId === item.assignmentId && other.kind === item.kind
        ? by
          ? [by]
          : []
        : [other],
    ),
  );
}

/**
 * Sends what's saved, oldest first, and says whether any of it was settled.
 * Each stays on the phone until the server takes it or turns it down for
 * good (already clocked in, booking cancelled, too late); one that needs a
 * reason waits for the worker, and a booking's clock-out waits for its
 * clock-in (Codex review).
 */
async function sendQueue(): Promise<boolean> {
  let settled = false;
  const held = new Set<string>();
  for (;;) {
    const item = readQueue().find((saved) => !held.has(saved.assignmentId));
    if (!item || !navigator.onLine) return settled;
    if (item.needsReason) {
      held.add(item.assignmentId);
      continue;
    }
    let result: ClockResult;
    try {
      result = await clockShift(item.jobId, item.assignmentId, {
        ...item,
        offline: true,
      });
    } catch {
      return settled; // Still no signal.
    }
    if (result.status === "error" && result.fieldErrors?.reason) {
      replaceSaved(item, { ...item, needsReason: true });
      held.add(item.assignmentId);
    } else if (result.status === "error" && result.retry) {
      held.add(item.assignmentId);
    } else {
      replaceSaved(item, null);
      settled = true;
      if (result.status === "error") toast.error(result.message);
      else if (result.status === "success") toast.success(result.message);
    }
  }
}

// One send at a time, so nothing goes twice; a call made meanwhile runs
// it again afterwards, for anything saved since.
let sending: Promise<boolean> | null = null;
let again = false;

function sendSaved(): Promise<boolean> {
  if (sending) {
    again = true;
    return sending;
  }
  sending = (async () => {
    let settled = false;
    try {
      do {
        again = false;
        settled = (await sendQueue()) || settled;
      } while (again);
    } finally {
      sending = null;
    }
    return settled;
  })();
  return sending;
}

const LABELS = { clock_in: "Clock in", clock_out: "Clock out" } as const;
const NAMES = { clock_in: "clock-in", clock_out: "clock-out" } as const;

/**
 * Clocking in and out on the day (brief §4.6), with a location check. With
 * no signal, a clock-in or clock-out is kept on the phone with the time it
 * happened, and sent as soon as the phone is back online; a clock-out can
 * be saved while the clock-in waits.
 */
export function ClockCard({
  jobId,
  assignmentId,
  next,
  timeZone,
}: {
  jobId: string;
  assignmentId: string;
  /** What the worker can do now. */
  next: "clock_in" | "clock_out";
  /** The site's, for the saved times. */
  timeZone: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [needsReason, setNeedsReason] = useState<ClockInput | null>(null);
  const [reason, setReason] = useState("");
  const queued = useSyncExternalStore(subscribe, queueSnapshot, () => "[]");
  // This booking's saved clock-ins and clock-outs, oldest first.
  const saved = useMemo(() => {
    try {
      return (JSON.parse(queued) as Queued[]).filter(
        (item) => item.assignmentId === assignmentId,
      );
    } catch {
      return [];
    }
  }, [queued, assignmentId]);
  // The saved one at the front, when the server wants a reason for it.
  const asking = saved[0]?.needsReason ? saved[0] : null;
  const clockNext =
    saved.length === 0
      ? next
      : saved.some((item) => item.kind === "clock_out")
        ? null
        : "clock_out";

  const flush = useCallback(async () => {
    if (await sendSaved()) router.refresh();
  }, [router]);

  // Anything saved without signal goes as soon as there's a connection.
  useEffect(() => {
    void flush();
    window.addEventListener("online", flush);
    return () => window.removeEventListener("online", flush);
  }, [flush]);

  function save(input: ClockInput) {
    writeQueue([...readQueue(), { ...input, jobId, assignmentId }]);
  }

  async function send(input: ClockInput) {
    try {
      const result = await clockShift(jobId, assignmentId, input);
      if (result.status === "error") {
        if (result.fieldErrors?.reason) setNeedsReason(input);
        else toast.error(result.message);
        return;
      }
      if (result.status === "success") toast.success(result.message);
    } catch {
      // The signal went, so it waits on the phone.
      save(input);
    }
    setNeedsReason(null);
    setReason("");
  }

  async function onClock() {
    if (!clockNext) return;
    setBusy(true);
    try {
      const fix = await currentFix();
      const input: ClockInput = {
        kind: clockNext,
        occurredAt: new Date().toISOString(),
        lat: fix?.latitude ?? null,
        lng: fix?.longitude ?? null,
        accuracy: fix?.accuracy ?? null,
        reason: "",
        offline: false,
      };
      if (saved.length > 0 || !navigator.onLine) {
        // After what's already saved, in order.
        save(input);
        await flush();
      } else await send(input);
    } finally {
      setBusy(false);
    }
  }

  async function onReason(event: React.FormEvent) {
    event.preventDefault();
    const why = reason.trim();
    if (!why) return;
    setBusy(true);
    try {
      if (asking) {
        replaceSaved(asking, { ...asking, reason: why, needsReason: false });
        setReason("");
        await flush();
      } else if (needsReason) await send({ ...needsReason, reason: why });
    } finally {
      setBusy(false);
    }
  }

  const pending = asking ?? needsReason;
  const savedList = saved
    .map(
      (item) =>
        `${NAMES[item.kind]} at ${formatTime(item.occurredAt, timeZone)}`,
    )
    .join(" and ");

  return (
    <div className="space-y-3">
      {pending ? (
        <form onSubmit={onReason} className="space-y-3">
          <Alert variant="warning">
            <AlertDescription>
              {asking
                ? `Your ${NAMES[asking.kind]} at ${formatTime(asking.occurredAt, timeZone)} is saved on your phone. Your phone couldn't tell where you were, or says you weren't at the site, so say why to send it.`
                : `Your phone says you're not at the site, or it couldn't tell where you are. You can still ${LABELS[pending.kind].toLowerCase()}: just say why.`}
            </AlertDescription>
          </Alert>
          <div className="space-y-1.5">
            <Label htmlFor="clock-reason">Why?</Label>
            <Textarea
              id="clock-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={2}
              maxLength={500}
            />
          </div>
          <Button type="submit" size="lg" disabled={busy || !reason.trim()}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {asking
              ? `Send ${NAMES[asking.kind]}`
              : `${LABELS[pending.kind]} anyway`}
          </Button>
        </form>
      ) : (
        <>
          {saved.length > 0 ? (
            <Alert variant="info">
              <AlertDescription>
                {savedList.charAt(0).toUpperCase() + savedList.slice(1)} saved
                on your phone. There&apos;s no signal, so we&apos;ll send{" "}
                {saved.length > 1 ? "them" : "it"} as soon as you&apos;re back
                online.
              </AlertDescription>
            </Alert>
          ) : null}
          {clockNext ? (
            <Button
              type="button"
              size="lg"
              className="w-full sm:w-auto"
              disabled={busy}
              onClick={onClock}
            >
              {busy ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : (
                <MapPin aria-hidden />
              )}
              {busy ? "Checking where you are…" : LABELS[clockNext]}
            </Button>
          ) : null}
        </>
      )}
      <p className="text-sm text-muted-foreground">
        We use your phone&apos;s location to check you&apos;re at the site.{" "}
        <Link
          href={`/worker/shifts/${jobId}/safety?booking=${assignmentId}`}
          className="font-medium text-primary underline underline-offset-4"
        >
          Report a safety issue
        </Link>
      </p>
    </div>
  );
}
