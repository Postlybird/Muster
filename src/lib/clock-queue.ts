import type {
  ClockInput,
  ClockResult,
} from "@/app/worker/(app)/shifts/[id]/actions";

/**
 * Clock-ins and clock-outs kept on the phone, with the time they happened,
 * until the server takes them or turns them down for good, however long
 * that takes (brief §4.6): saved when there's no signal, or when something
 * on our side stopped one going through. Each belongs to the worker who
 * saved it (`userId`) and goes only while they're signed in, so on a shared
 * phone nobody else's are sent or lost, and the worker app sends them from
 * any page, trying again while any wait (Codex re-checks). Runs only in the
 * browser.
 */
export type SavedClock = ClockInput & {
  jobId: string;
  assignmentId: string;
  /** The server wants a reason: no location, or away from the site. */
  needsReason?: boolean;
  /** As this tab changed it, which the phone couldn't save. */
  unsaved?: boolean;
};

export type SendClock = (
  jobId: string,
  assignmentId: string,
  input: ClockInput,
) => Promise<ClockResult>;

export const CLOCK_NAMES = {
  clock_in: "clock-in",
  clock_out: "clock-out",
} as const;

/** How often saved ones are tried again while any wait. */
export const RETRY_MS = 30_000;

const QUEUE_KEY = "clock-queue";

// Read through a tiny store, so screens show what's saved straight away.
const listeners = new Set<() => void>();

function tellListeners() {
  for (const listener of listeners) listener();
}

/**
 * Changes this tab made that the phone couldn't save: one the server
 * settled (null), which this tab neither sends nor shows again, or one it
 * wants a reason for, or that the worker answered, which this tab asks for
 * and sends while it's open, the rest going meanwhile. Saved with the rest
 * once the phone can save again (Codex re-checks).
 */
const keptHere = new Map<string, SavedClock | null>();

function keyOf(item: SavedClock): string {
  return `${item.assignmentId} ${item.kind} ${item.occurredAt}`;
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function queueSnapshot(): string {
  let stored: string;
  try {
    stored = localStorage.getItem(QUEUE_KEY) ?? "[]";
  } catch {
    return "[]";
  }
  if (keptHere.size === 0) return stored;
  return JSON.stringify(
    parse(stored).flatMap((item) => {
      const kept = keptHere.get(keyOf(item));
      if (kept === undefined) return [item];
      return kept ? [{ ...kept, unsaved: true }] : [];
    }),
  );
}

function parse(snapshot: string): SavedClock[] {
  try {
    const items: unknown = JSON.parse(snapshot);
    return Array.isArray(items) ? items.filter(isSaved) : [];
  } catch {
    return [];
  }
}

/** Anything else on the phone is left out, so it can't stop the worker app. */
function isSaved(item: unknown): item is SavedClock {
  const { kind, jobId, assignmentId, occurredAt } = (item ??
    {}) as Partial<SavedClock>;
  return (
    (kind === "clock_in" || kind === "clock_out") &&
    typeof jobId === "string" &&
    typeof assignmentId === "string" &&
    !Number.isNaN(Date.parse(occurredAt ?? ""))
  );
}

/** False when the phone couldn't save it. */
function writeQueue(items: SavedClock[]): boolean {
  let kept = true;
  try {
    localStorage.setItem(
      QUEUE_KEY,
      JSON.stringify(items.map((item) => ({ ...item, unsaved: undefined }))),
    );
    // Saved, with what this tab kept.
    keptHere.clear();
  } catch {
    kept = false;
  }
  tellListeners();
  return kept;
}

/** Ones saved before we noted whose they are count as the signed-in person's. */
function isMine(item: SavedClock, userId: string): boolean {
  return !item.userId || item.userId === userId;
}

/** This person's saved clock-ins and clock-outs, oldest first. */
export function savedBy(snapshot: string, userId: string): SavedClock[] {
  return parse(snapshot).filter((item) => isMine(item, userId));
}

/** Saves one after the rest; false when the phone couldn't. */
export function keepClock(item: SavedClock): boolean {
  return writeQueue([...parse(queueSnapshot()), item]);
}

/**
 * Changes a saved one, or takes it off the phone (null). False when the
 * phone couldn't, and this tab keeps the change instead.
 */
export function replaceSaved(item: SavedClock, by: SavedClock | null): boolean {
  const saved = writeQueue(
    parse(queueSnapshot()).flatMap((other) =>
      other.assignmentId === item.assignmentId && other.kind === item.kind
        ? by
          ? [by]
          : []
        : [other],
    ),
  );
  if (!saved) {
    keptHere.set(keyOf(item), by);
    tellListeners();
  }
  return saved;
}

/**
 * The next to send: this person's, oldest first. One that needs a reason,
 * or whose booking is `waiting` (it couldn't go on our side this time),
 * holds back the rest of its booking, so a clock-out never goes before
 * its clock-in.
 */
export function nextToSend(
  items: readonly SavedClock[],
  userId: string,
  waiting: ReadonlySet<string>,
): SavedClock | undefined {
  const held = new Set(waiting);
  for (const item of items) {
    if (!isMine(item, userId) || held.has(item.assignmentId)) continue;
    if (!item.needsReason) return item;
    held.add(item.assignmentId);
  }
  return undefined;
}

/**
 * What the server's answer means: ask why, try again later, wait for the
 * person it's from to sign in again, or done (taken, or turned down for
 * good).
 */
export function outcomeOf(
  result: ClockResult,
): "reason" | "retry" | "account" | "done" {
  if (result.status !== "error") return "done";
  if (result.otherAccount) return "account";
  if (result.fieldErrors?.reason) return "reason";
  return result.retry ? "retry" : "done";
}

let running: Promise<boolean> | null = null;
let again = false;

/**
 * Sends this person's saved clock-ins and clock-outs, one run at a time,
 * reporting each one the server settles, and says whether the page should
 * refresh: one was settled, or someone else is signed in now, so the rest
 * wait for this person (Codex re-check). A call made meanwhile has the run
 * go again, for anything saved since, and gets false, as the run's own
 * caller refreshes.
 */
export function sendSaved(
  userId: string,
  send: SendClock,
  report: (result: ClockResult) => void,
): Promise<boolean> {
  if (running) {
    again = true;
    return running.then(() => false);
  }
  running = (async () => {
    // Starts once `running` is set, so it can't end (and clear it) before.
    await Promise.resolve();
    // Bookings whose next one couldn't go on our side wait for the next run.
    const waiting = new Set<string>();
    let settled = false;
    try {
      do {
        again = false;
        for (;;) {
          const item = navigator.onLine
            ? nextToSend(parse(queueSnapshot()), userId, waiting)
            : undefined;
          if (!item) break;
          const { kind, occurredAt, lat, lng, accuracy, reason } = item;
          const result = await send(item.jobId, item.assignmentId, {
            kind,
            occurredAt,
            lat,
            lng,
            accuracy,
            reason,
            offline: true,
            userId: item.userId,
          }).catch(() => null);
          if (!result) return settled; // Still no signal.
          const outcome = outcomeOf(result);
          if (outcome === "account") return true;
          if (outcome === "retry") waiting.add(item.assignmentId);
          else {
            // Kept in this tab if the phone can't save it, so it's never
            // sent twice, and a reason is still asked for.
            replaceSaved(
              item,
              outcome === "reason" ? { ...item, needsReason: true } : null,
            );
            if (outcome === "done") {
              settled = true;
              report(result);
            }
          }
        }
      } while (again);
      return settled;
    } finally {
      running = null;
    }
  })();
  return running;
}
