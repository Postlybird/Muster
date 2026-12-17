import { beforeEach, describe, expect, it, vi } from "vitest";

import { announceLaunch, announcedText, LAUNCH_BATCH } from "./launch";

// Who has signed up and who has already been told, as allRows() reads
// them, and notify() saving or not saving each message.
const { rows, notify } = vi.hoisted(() => ({
  rows: new Map<string, unknown[]>(),
  notify: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/supabase/all-rows", () => ({
  allRows: async (label: string) => rows.get(label) ?? [],
}));
vi.mock("./notifications", () => ({ notify }));
vi.mock("./settings", () => ({ getAllSettings: vi.fn() }));

const person = (n: number) => ({
  id: `p${n}`,
  role: n % 2 ? "worker" : "business_user",
});

beforeEach(() => {
  rows.clear();
  notify.mockReset();
});

describe("telling everyone we're open (Audit 05)", () => {
  it("counts only the messages it saved, and keeps the rest to tell", async () => {
    // Twelve people, two told before; five of the other ten can't be saved.
    rows.set(
      "people",
      Array.from({ length: 12 }, (_, i) => person(i)),
    );
    rows.set("launch messages", [{ profile_id: "p0" }, { profile_id: "p1" }]);
    const failing = new Set(["p3", "p4", "p6", "p9", "p11"]);
    notify.mockImplementation(
      async (_key, profileId: string) => !failing.has(profileId),
    );

    await expect(announceLaunch()).resolves.toEqual({
      told: 5,
      notSaved: 5,
      left: 5,
    });
    // Each of the ten was tried once, by their own kind of message.
    expect(notify).toHaveBeenCalledTimes(10);
    expect(notify).toHaveBeenCalledWith(
      "launch_open_worker",
      "p3",
      {},
      { dedupeKey: "launch_open:p3", url: "/worker/shifts" },
    );
    expect(notify).toHaveBeenCalledWith(
      "launch_open_business",
      "p4",
      {},
      { dedupeKey: "launch_open:p4", url: "/business/post" },
    );
  });

  it("tells a batch at a time", async () => {
    rows.set(
      "people",
      Array.from({ length: LAUNCH_BATCH + 3 }, (_, i) => person(i)),
    );
    notify.mockResolvedValue(true);
    await expect(announceLaunch()).resolves.toEqual({
      told: LAUNCH_BATCH,
      notSaved: 0,
      left: 3,
    });
  });

  it("says what it really did", () => {
    const sofar = "So far: 5 sent, 0 waiting to be sent, 0 couldn't be sent.";
    expect(announcedText({ told: 5, notSaved: 5, left: 5 }, sofar)).toBe(
      `This time, 5 more people. 5 couldn't be added to the queue, so they haven't been told yet. ${sofar} 5 still to tell: press it again for the next ${LAUNCH_BATCH}, tomorrow on the free email plan (it sends 100 emails a day).`,
    );
    expect(announcedText({ told: 5, notSaved: 0, left: 0 }, sofar)).toBe(
      `This time, 5 more people. ${sofar}`,
    );
    expect(announcedText({ told: 0, notSaved: 0, left: 0 }, sofar)).toBe(
      `Everyone has already been told. ${sofar}`,
    );
  });
});
