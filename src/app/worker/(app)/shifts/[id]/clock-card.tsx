"use client";

import { Loader2, MapPin } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  CLOCK_NAMES,
  keepClock,
  outcomeOf,
  queueSnapshot,
  replaceSaved,
  savedBy,
  subscribe,
  type SavedClock,
} from "@/lib/clock-queue";
import { formatDayShort, formatTime } from "@/lib/format";
import { currentFix } from "@/lib/phone-location";

import { clockShift, type ClockInput } from "./actions";

const LABELS = { clock_in: "Clock in", clock_out: "Clock out" } as const;

/**
 * Clocking in and out on the day (brief §4.6), with a location check. With
 * no signal, or when something on our side stops it going through, a
 * clock-in or clock-out is kept on the phone with the time it happened and
 * sent by the worker app as soon as it can (`ClockSender`); a clock-out can
 * be saved while the clock-in waits. Anything saved for this job shows
 * here, also once the shift is over, so the worker can say why when the
 * server asks (Codex re-check).
 */
export function ClockCard({
  jobId,
  userId,
  live,
  timeZone,
}: {
  jobId: string;
  /** The signed-in worker's, so only their own saved ones show. */
  userId: string;
  /** The booking on now and what the worker can do, or null for none. */
  live: { assignmentId: string; next: "clock_in" | "clock_out" } | null;
  /** The site's, for the saved times. */
  timeZone: string;
}) {
  const [busy, setBusy] = useState(false);
  // One the server wants a reason for before it takes it, with its booking.
  const [needsReason, setNeedsReason] = useState<{
    assignmentId: string;
    input: ClockInput;
  } | null>(null);
  const [reason, setReason] = useState("");
  const queued = useSyncExternalStore(subscribe, queueSnapshot, () => "[]");
  // This job's saved clock-ins and clock-outs, oldest first.
  const saved = useMemo(
    () => savedBy(queued, userId).filter((item) => item.jobId === jobId),
    [queued, userId, jobId],
  );
  // The live booking's go after anything of its own already saved.
  const ours = saved.filter((item) => item.assignmentId === live?.assignmentId);
  // A saved one the server wants a reason for.
  const asking = saved.find((item) => item.needsReason) ?? null;
  const clockNext = !live
    ? null
    : ours.length === 0
      ? live.next
      : ours.some((item) => item.kind === "clock_out")
        ? null
        : "clock_out";

  function keep(assignmentId: string, input: ClockInput) {
    if (!keepClock({ ...input, jobId, assignmentId })) {
      toast.error(
        `Your phone couldn't keep your ${CLOCK_NAMES[input.kind]} to send later, so it hasn't gone. Try again when you have signal.`,
      );
    }
  }

  async function send(assignmentId: string, input: ClockInput) {
    const result = await clockShift(jobId, assignmentId, input).catch(
      () => null,
    );
    // No signal, something on our side, or someone else signed in since
    // the page loaded: it waits on the phone.
    const outcome = result ? outcomeOf(result) : "retry";
    if (outcome === "reason") {
      setNeedsReason({ assignmentId, input });
      return;
    }
    if (outcome === "retry" || outcome === "account") {
      keep(assignmentId, input);
    } else if (result?.status === "error") {
      toast.error(result.message);
      return;
    } else if (result?.status === "success") toast.success(result.message);
    setNeedsReason(null);
    setReason("");
  }

  async function onClock() {
    if (!live || !clockNext) return;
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
        userId,
      };
      // After what's already saved, in order.
      if (ours.length > 0 || !navigator.onLine) keep(live.assignmentId, input);
      else await send(live.assignmentId, input);
    } finally {
      setBusy(false);
    }
  }

  async function onReason(event: React.FormEvent) {
    event.preventDefault();
    const why = reason.trim();
    if (!why) return;
    if (asking) {
      // The worker app sends it straight away.
      if (
        replaceSaved(asking, { ...asking, reason: why, needsReason: false })
      ) {
        setReason("");
      } else toast.error("Your phone couldn't save that. Try again.");
      return;
    }
    if (!needsReason) return;
    setBusy(true);
    try {
      await send(needsReason.assignmentId, {
        ...needsReason.input,
        reason: why,
      });
    } finally {
      setBusy(false);
    }
  }

  const pending = asking ?? needsReason?.input;
  if (!live && !pending && saved.length === 0) return null;
  // The day too, for one from another of the job's shifts.
  const at = (item: SavedClock) =>
    item.assignmentId === live?.assignmentId
      ? formatTime(item.occurredAt, timeZone)
      : `${formatTime(item.occurredAt, timeZone)} on ${formatDayShort(item.occurredAt, timeZone)}`;
  const savedList = saved
    .map((item) => `${CLOCK_NAMES[item.kind]} at ${at(item)}`)
    .join(" and ");

  return (
    <div className="space-y-3">
      {pending ? (
        <form onSubmit={onReason} className="space-y-3">
          <Alert variant="warning">
            <AlertDescription>
              {asking
                ? `Your ${CLOCK_NAMES[asking.kind]} at ${at(asking)} is saved on your phone. Your phone couldn't tell where you were, or says you weren't at the site, so say why to send it.`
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
              ? `Send ${CLOCK_NAMES[asking.kind]}`
              : `${LABELS[pending.kind]} anyway`}
          </Button>
        </form>
      ) : (
        <>
          {saved.length > 0 ? (
            <Alert variant="info">
              <AlertDescription>
                {savedList.charAt(0).toUpperCase() + savedList.slice(1)} saved
                on your phone. We&apos;ll keep trying to send{" "}
                {saved.length > 1 ? "them" : "it"}.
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
      {live ? (
        <p className="text-sm text-muted-foreground">
          We use your phone&apos;s location to check you&apos;re at the site.{" "}
          <Link
            href={`/worker/shifts/${jobId}/safety?booking=${live.assignmentId}`}
            className="font-medium text-primary underline underline-offset-4"
          >
            Report a safety issue
          </Link>
        </p>
      ) : null}
    </div>
  );
}
