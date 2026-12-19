"use client";

import { Loader2, MapPin } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from "react";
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
import { signedInNow } from "@/lib/signed-in-as";
import { useHydrated } from "@/lib/use-hydrated";

import { clockShift, type ClockInput } from "./actions";

const LABELS = { clock_in: "Clock in", clock_out: "Clock out" } as const;

/** How old the page can be before it's refreshed. */
const STALE_MS = 10 * 60_000;

/**
 * Clocking in and out on the day (brief §4.6), with a location check. With
 * no signal, or when something on our side stops it going through, a
 * clock-in or clock-out is kept on the phone with the time it happened and
 * sent by the worker app as soon as it can (`ClockSender`); a clock-out can
 * be saved while the clock-in waits. Anything saved for this job shows
 * here, also once the shift is over, so the worker can say why when the
 * server asks (Codex re-check). A tap is taken only while the person the
 * page is for is signed in, so a page left open isn't used once someone
 * else has signed in, and the page refreshes once it's more than 10
 * minutes old, so it's never a day out of date (Codex pre-pilot re-check,
 * 77): if there's no signal then, as soon as there is, and the button
 * waits for it, naming the shift's day (Codex focused re-check).
 */
export function ClockCard({
  jobId,
  userId,
  live,
  renderedAt,
  timeZone,
}: {
  jobId: string;
  /** The signed-in worker's, so only their own saved ones show. */
  userId: string;
  /** When our server read the shift on now, in milliseconds. */
  renderedAt: number;
  /** The booking on now, its start and what the worker can do, or null. */
  live: {
    assignmentId: string;
    startsAt: string;
    next: "clock_in" | "clock_out";
  } | null;
  /** The site's, for the saved times. */
  timeZone: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  // Greyed out until the page is ready, so a tap on a slow phone can't
  // look like it clocked them in when nothing happened.
  const hydrated = useHydrated();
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

  // The page as it is now, once what's on it is more than 10 minutes old,
  // counted from when our server read it: when it's shown again after a
  // while, brought back after being hidden for a change of account, or
  // started late on a slow phone (Codex's review of the follow-up, 77).
  // Without signal, as a refresh that can't reach us swaps the page for the
  // browser's offline one, and the clock with it, it waits for the signal
  // to come back, and the button still works meanwhile (Codex focused
  // re-check). At most once in 10 minutes, so a phone whose clock is out
  // can't keep refreshing it.
  const refreshedAt = useRef(0);
  useEffect(() => {
    const check = () => {
      const now = Date.now();
      if (
        document.visibilityState === "hidden" ||
        !navigator.onLine ||
        now - renderedAt <= STALE_MS ||
        now - refreshedAt.current <= STALE_MS
      ) {
        return;
      }
      refreshedAt.current = now;
      startRefresh(() => router.refresh());
    };
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    return () => {
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
    };
  }, [router, renderedAt]);

  /**
   * Whether the person this page is for is still the one signed in. If
   * not, the page refreshes, once there's signal (as above). A session the
   * phone can't read doesn't stop a tap, but `sure` asks for the phone to
   * say it's them: a tap the server turned away as someone else's is kept
   * for this person only then (Codex focused re-check).
   */
  async function stillTheirs(sure = false) {
    const now = await signedInNow();
    if (now === userId || (now === undefined && !sure)) return true;
    setNeedsReason(null);
    setReason("");
    toast.error(
      now === undefined
        ? "We couldn't tell who's signed in on this phone, so this hasn't gone. Sign in again, then try again."
        : now
          ? "Someone else is signed in now, so this page is out of date."
          : "You've been signed out, so this page is out of date.",
    );
    if (navigator.onLine) router.refresh();
    return false;
  }

  function keep(assignmentId: string, input: ClockInput): boolean {
    if (keepClock({ ...input, jobId, assignmentId })) return true;
    toast.error(
      `Your phone couldn't keep your ${CLOCK_NAMES[input.kind]} to send later, so it hasn't gone. Try again when you have signal.`,
    );
    return false;
  }

  async function send(assignmentId: string, input: ClockInput) {
    const result = await clockShift(jobId, assignmentId, input).catch(
      () => null,
    );
    // No signal, something on our side, or the server couldn't tell it's
    // them just now: it waits on the phone. Only if the phone says they're
    // still the one signed in, as it's never kept for anyone else.
    const outcome = result ? outcomeOf(result) : "retry";
    if (outcome === "reason") {
      setNeedsReason({ assignmentId, input });
      return;
    }
    if (outcome === "account" && !(await stillTheirs(true))) return;
    if (outcome === "retry" || outcome === "account") {
      // Kept, or the reason typed stays to try again.
      if (!keep(assignmentId, input)) return;
    } else if (result?.status === "error") {
      toast.error(result.message);
      return;
    } else if (result?.status === "success") toast.success(result.message);
    setNeedsReason(null);
    setReason("");
  }

  async function onClock() {
    if (!live || !clockNext || !(await stillTheirs())) return;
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
    if (!why || !(await stillTheirs())) return;
    if (asking) {
      // The worker app sends it straight away. If the phone can't save the
      // reason, this page keeps it, and says so (Codex re-check).
      replaceSaved(asking, { ...asking, reason: why, needsReason: false });
      setReason("");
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
  // What the phone couldn't save goes only while this page is open.
  const keepOpen = (them: boolean) =>
    ` Your phone can't save anything more just now, so keep this page open until ${them ? "they're" : "it's"} sent.`;

  return (
    <div className="space-y-3">
      {pending ? (
        <form onSubmit={onReason} className="space-y-3">
          <Alert variant="warning">
            <AlertDescription>
              {asking
                ? `Your ${CLOCK_NAMES[asking.kind]} at ${at(asking)} is saved on your phone. Your phone couldn't tell where you were, or says you weren't at the site, so say why to send it.${asking.unsaved ? keepOpen(false) : ""}`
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
                {saved.some((item) => item.unsaved)
                  ? keepOpen(saved.length > 1)
                  : null}
              </AlertDescription>
            </Alert>
          ) : null}
          {clockNext && live ? (
            <Button
              type="button"
              size="lg"
              className="w-full sm:w-auto"
              disabled={busy || refreshing || !hydrated}
              onClick={onClock}
            >
              {busy || refreshing ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : (
                <MapPin aria-hidden />
              )}
              {busy
                ? "Checking where you are…"
                : `${LABELS[clockNext]}: ${formatDayShort(live.startsAt, timeZone)}`}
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
