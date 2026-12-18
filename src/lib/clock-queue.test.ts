import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ClockResult } from "@/app/worker/(app)/shifts/[id]/actions";

import {
  keepClock,
  nextToSend,
  outcomeOf,
  queueSnapshot,
  replaceSaved,
  savedBy,
  sendSaved,
  type SavedClock,
  type SendClock,
} from "./clock-queue";

const HOUR = 3_600_000;

function item(
  userId: string | undefined,
  assignmentId: string,
  kind: SavedClock["kind"],
  extra: Partial<SavedClock> = {},
): SavedClock {
  return {
    kind,
    occurredAt: new Date(Date.now() - HOUR).toISOString(),
    lat: null,
    lng: null,
    accuracy: null,
    reason: "No signal",
    offline: true,
    jobId: "job",
    assignmentId,
    userId,
    ...extra,
  };
}

const done: ClockResult = { status: "success", message: "Clocked in." };
const retry: ClockResult = {
  status: "error",
  message: "Couldn't save that.",
  retry: true,
};
const why: ClockResult = {
  status: "error",
  message: "Say why you're not at the site.",
  fieldErrors: { reason: ["Say why you're not at the site"] },
};
const elsewhere: ClockResult = {
  status: "error",
  message: "Someone else is signed in, so this waits for you.",
  otherAccount: true,
};

describe("which saved clock-in or clock-out goes next (Codex re-check)", () => {
  it("sends only the signed-in worker's own, and ones saved before we noted whose", () => {
    const fatima = item("fatima", "f1", "clock_in");
    const hannah = item("hannah", "h1", "clock_in");
    const before = item(undefined, "o1", "clock_in");
    expect(nextToSend([fatima, hannah], "hannah", new Set())).toBe(hannah);
    expect(nextToSend([fatima, hannah], "fatima", new Set())).toBe(fatima);
    expect(nextToSend([fatima, before], "hannah", new Set())).toBe(before);
    expect(nextToSend([fatima], "hannah", new Set())).toBeUndefined();
  });

  it("holds back a booking's clock-out behind a clock-in that needs a reason or waits", () => {
    const asks = item("hannah", "h1", "clock_in", { needsReason: true });
    const out = item("hannah", "h1", "clock_out");
    const other = item("hannah", "h2", "clock_in");
    expect(nextToSend([asks, out, other], "hannah", new Set())).toBe(other);
    const first = item("hannah", "h1", "clock_in");
    expect(nextToSend([first, out, other], "hannah", new Set(["h1"]))).toBe(
      other,
    );
    expect(nextToSend([asks, out], "hannah", new Set())).toBeUndefined();
  });

  it("leaves out anything on the phone that isn't a saved clock-in or clock-out", () => {
    const hannah = item("hannah", "h1", "clock_in");
    const odd = [null, 5, "x", { kind: "clock_in" }];
    const undated = { ...hannah, occurredAt: "soon" };
    expect(
      savedBy(JSON.stringify([...odd, undated, hannah]), "hannah"),
    ).toEqual([hannah]);
    expect(savedBy('{"kind":"clock_in"}', "hannah")).toEqual([]);
  });

  it("reads the server's answer", () => {
    expect(outcomeOf(done)).toBe("done");
    expect(outcomeOf(why)).toBe("reason");
    expect(outcomeOf(retry)).toBe("retry");
    expect(outcomeOf(elsewhere)).toBe("account");
    expect(outcomeOf({ status: "error", message: "Too late." })).toBe("done");
  });
});

describe("sending what's saved (Codex re-check)", () => {
  let stored: Record<string, string>;
  let online: boolean;

  beforeEach(() => {
    stored = {};
    online = true;
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored[key] ?? null,
      setItem: (key: string, value: string) => {
        stored[key] = value;
      },
    });
    vi.stubGlobal("navigator", {
      get onLine() {
        return online;
      },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const save = (...items: SavedClock[]) => {
    stored["clock-queue"] = JSON.stringify(items);
  };
  const saved = () => JSON.parse(queueSnapshot()) as SavedClock[];
  const by = (answers: Record<string, ClockResult | "no signal">) => {
    const sent: string[] = [];
    const send: SendClock = async (_job, assignmentId, input) => {
      const key = `${assignmentId} ${input.kind}`;
      sent.push(key);
      const answer = answers[key] ?? done;
      if (answer === "no signal") throw new TypeError("Failed to fetch");
      return answer;
    };
    return { send, sent };
  };

  it("leaves another worker's alone on a shared phone", async () => {
    const fatima = item("fatima", "f1", "clock_in");
    save(fatima, item("hannah", "h1", "clock_in"));
    const { send, sent } = by({});
    const report = vi.fn();
    expect(await sendSaved("hannah", send, report)).toBe(true);
    expect(sent).toEqual(["h1 clock_in"]);
    expect(report).toHaveBeenCalledWith(done);
    expect(saved()).toEqual([fatima]);
  });

  it("keeps one that couldn't go on our side, with its clock-out behind it", async () => {
    const first = item("hannah", "h1", "clock_in");
    const out = item("hannah", "h1", "clock_out");
    save(first, out);
    const { send, sent } = by({ "h1 clock_in": retry });
    const report = vi.fn();
    expect(await sendSaved("hannah", send, report)).toBe(false);
    expect(sent).toEqual(["h1 clock_in"]);
    expect(report).not.toHaveBeenCalled();
    expect(saved()).toEqual([first, out]);

    // The next try takes both, in order.
    const next = by({});
    expect(await sendSaved("hannah", next.send, report)).toBe(true);
    expect(next.sent).toEqual(["h1 clock_in", "h1 clock_out"]);
    expect(saved()).toEqual([]);
  });

  it("asks why, and keeps it, when the server wants a reason", async () => {
    const first = item("hannah", "h1", "clock_in", { reason: "" });
    save(first);
    const { send } = by({ "h1 clock_in": why });
    expect(await sendSaved("hannah", send, vi.fn())).toBe(false);
    expect(saved()).toEqual([{ ...first, needsReason: true }]);
  });

  it("stops without signal, keeping everything", async () => {
    const first = item("hannah", "h1", "clock_in");
    save(first);
    const { send } = by({ "h1 clock_in": "no signal" });
    expect(await sendSaved("hannah", send, vi.fn())).toBe(false);
    expect(saved()).toEqual([first]);
    online = false;
    const offline = by({});
    expect(await sendSaved("hannah", offline.send, vi.fn())).toBe(false);
    expect(offline.sent).toEqual([]);
    // A run with nothing to do doesn't stop the next one.
    online = true;
    const back = by({});
    expect(await sendSaved("hannah", back.send, vi.fn())).toBe(true);
    expect(back.sent).toEqual(["h1 clock_in"]);
  });

  it("stops, keeping everything, once someone else is signed in", async () => {
    const first = item("hannah", "h1", "clock_in");
    const other = item("hannah", "h2", "clock_in");
    save(first, other);
    const owners: (string | undefined)[] = [];
    const send: SendClock = async (_job, _assignment, input) => {
      owners.push(input.userId);
      return elsewhere;
    };
    const report = vi.fn();
    // The page refreshes, for whoever is signed in now.
    expect(await sendSaved("hannah", send, report)).toBe(true);
    expect(owners).toEqual(["hannah"]);
    expect(report).not.toHaveBeenCalled();
    expect(saved()).toEqual([first, other]);
  });

  it("never sends one twice when the phone can't change what's saved", async () => {
    // Its own booking, as this tab remembers it was sent.
    const stuck = item("hannah", "h5", "clock_in");
    save(stuck);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored[key] ?? null,
      setItem: () => {
        throw new DOMException("Full", "QuotaExceededError");
      },
    });
    const { send, sent } = by({});
    const report = vi.fn();
    expect(await sendSaved("hannah", send, report)).toBe(true);
    // Not on the next tries either, and this tab stops showing it.
    expect(await sendSaved("hannah", send, report)).toBe(false);
    expect(await sendSaved("hannah", send, report)).toBe(false);
    expect(sent).toEqual(["h5 clock_in"]);
    expect(report).toHaveBeenCalledTimes(1);
    expect(saved()).toEqual([]);
    expect(JSON.parse(stored["clock-queue"]!)).toEqual([stuck]);
  });

  // Codex re-check: one the server wanted a reason for, which the phone
  // couldn't mark, was sent again every 30 seconds without asking why, and
  // held up the rest.
  it("asks why in this tab when the phone can't save that, and the rest still go", async () => {
    const asked = item("hannah", "h6", "clock_in", { reason: "" });
    const other = item("hannah", "h7", "clock_in");
    save(asked, other);
    const full = () => {
      throw new DOMException("Full", "QuotaExceededError");
    };
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored[key] ?? null,
      setItem: full,
    });
    const { send, sent } = by({ "h6 clock_in": why });
    const report = vi.fn();
    expect(await sendSaved("hannah", send, report)).toBe(true);
    expect(sent).toEqual(["h6 clock_in", "h7 clock_in"]);
    expect(report).toHaveBeenCalledWith(done);
    expect(saved()).toEqual([{ ...asked, needsReason: true, unsaved: true }]);
    // It waits for the worker, not sent again.
    expect(await sendSaved("hannah", send, report)).toBe(false);
    expect(sent).toHaveLength(2);

    // Answered on the shift's page, it goes with the reason, once.
    const [waiting] = saved();
    expect(
      replaceSaved(waiting!, {
        ...waiting!,
        reason: "The gate was locked",
        needsReason: false,
      }),
    ).toBe(false);
    const reasons: string[] = [];
    const answered: SendClock = async (_job, _assignment, input) => {
      reasons.push(input.reason);
      return done;
    };
    expect(await sendSaved("hannah", answered, report)).toBe(true);
    expect(await sendSaved("hannah", answered, report)).toBe(false);
    expect(reasons).toEqual(["The gate was locked"]);
    expect(saved()).toEqual([]);
    // The phone still has both as first saved.
    expect(JSON.parse(stored["clock-queue"]!)).toEqual([asked, other]);
  });

  it("saves what this tab kept once the phone can save again", async () => {
    const asked = item("hannah", "h8", "clock_in", { reason: "" });
    save(asked);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored[key] ?? null,
      setItem: () => {
        throw new DOMException("Full", "QuotaExceededError");
      },
    });
    const { send } = by({ "h8 clock_in": why });
    await sendSaved("hannah", send, vi.fn());
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored[key] ?? null,
      setItem: (key: string, value: string) => {
        stored[key] = value;
      },
    });
    const out = item("hannah", "h8", "clock_out");
    expect(keepClock(out)).toBe(true);
    expect(JSON.parse(stored["clock-queue"]!)).toEqual([
      { ...asked, needsReason: true },
      out,
    ]);
    expect(saved()).toEqual([{ ...asked, needsReason: true }, out]);
  });

  it("keeps them however old, each for its own worker", async () => {
    const longAgo = new Date(Date.now() - 9 * 24 * HOUR).toISOString();
    const fatima = item("fatima", "f1", "clock_in", { occurredAt: longAgo });
    const hannah = item("hannah", "h1", "clock_in", { occurredAt: longAgo });
    save(fatima, hannah);
    const { send, sent } = by({});
    expect(await sendSaved("hannah", send, vi.fn())).toBe(true);
    expect(sent).toEqual(["h1 clock_in"]);
    expect(saved()).toEqual([fatima]);
  });

  it("runs once at a time, going again for one saved meanwhile", async () => {
    const first = item("hannah", "h1", "clock_in");
    const later = item("hannah", "h2", "clock_in");
    save(first);
    let joined: Promise<boolean> | undefined;
    const sent: string[] = [];
    const send: SendClock = async (_job, assignmentId) => {
      sent.push(assignmentId);
      if (!joined) {
        save(...saved(), later);
        joined = sendSaved("hannah", send, vi.fn());
      }
      return done;
    };
    expect(await sendSaved("hannah", send, vi.fn())).toBe(true);
    expect(await joined).toBe(false);
    expect(sent).toEqual(["h1", "h2"]);
    expect(saved()).toEqual([]);
  });
});
