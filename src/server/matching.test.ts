import { beforeEach, describe, expect, it, vi } from "vitest";

import { matchPostedJob, priceUnpricedWork } from "./matching";

const { matchJob, notify, marked, openShifts } = vi.hoisted(() => ({
  matchJob: vi.fn(),
  notify: vi.fn(),
  marked: [] as { values: unknown; filters: unknown[][] }[],
  openShifts: [] as {
    id: string;
    job_id: string;
    shift_pay: { shift_id: string } | null;
  }[],
}));

const SHIFTS = [
  {
    id: "s1",
    job_id: "j1",
    starts_at: "2026-12-18T19:00:00Z",
    jobs: {
      fill_mode: "auto",
      categories: { name: "General labourer" },
      sites: { suburb: "Manly", state: "NSW" },
    },
    shift_pay: {
      estimate_cents: 30_000,
      cost_rules: { urgent: { payPct: 20, billPct: 20 } },
    },
  },
  // Priced by matching that read the job before it became a call-out.
  {
    id: "s9",
    job_id: "j9",
    starts_at: "2026-12-18T19:00:00Z",
    jobs: {
      fill_mode: "auto",
      categories: { name: "General labourer" },
      sites: { suburb: "Manly", state: "NSW" },
    },
    shift_pay: { estimate_cents: 25_000, cost_rules: { urgent: null } },
  },
];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "shifts") {
        return {
          select: () => ({ in: async () => ({ data: SHIFTS, error: null }) }),
        };
      }
      // shift_matches: marking workers told.
      return {
        update: (values: unknown) => {
          const call = { values, filters: [] as unknown[][] };
          marked.push(call);
          const chain = {
            eq: (...args: unknown[]) => (call.filters.push(args), chain),
            in: (...args: unknown[]) => (call.filters.push(args), chain),
            is: async (...args: unknown[]) => {
              call.filters.push(args);
              return { error: null };
            },
          };
          return chain;
        },
      };
    },
  }),
}));
vi.mock("@/lib/supabase/all-rows", () => ({ allRows: async () => openShifts }));
vi.mock("@/lib/matching", () => ({ matchJob, matchWorker: vi.fn() }));
vi.mock("./notifications", () => ({ notify }));
vi.mock("./settings", () => ({ getAllSettings: async () => ({}) }));

beforeEach(() => {
  marked.length = 0;
  openShifts.length = 0;
  matchJob.mockReset();
  notify.mockReset();
});

describe("call-out offers (Audit 05)", () => {
  it("sends one message per worker, then marks them told about every shift offered", async () => {
    matchJob.mockResolvedValue([
      { profileId: "p1", workerId: "w1", shiftId: "s1" },
      { profileId: "p1", workerId: "w1", shiftId: "s2" },
    ]);
    notify.mockResolvedValue(true);
    await matchPostedJob("j1");
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(
      "urgent_offer",
      "p1",
      expect.objectContaining({ how: "First in gets it" }),
      {
        url: "/worker/shifts/j1",
        dedupeKey: "urgent_offer:s1:p1",
        shiftIds: ["s1"],
      },
    );
    expect(marked).toEqual([
      {
        values: { notified_at: expect.any(String) },
        filters: [
          ["worker_id", "w1"],
          ["shift_id", ["s1", "s2"]],
          ["notified_at", null],
        ],
      },
    ]);
  });

  it("waits for a price with the call-out loading before offering a shift (Codex targeted re-check)", async () => {
    matchJob.mockResolvedValue([
      { profileId: "p1", workerId: "w1", shiftId: "s9" },
    ]);
    notify.mockResolvedValue(true);
    await matchPostedJob("j9");
    expect(notify).not.toHaveBeenCalled();
    expect(marked).toEqual([]);
  });

  it("leaves a worker untold when their message couldn't be saved, so it's offered again", async () => {
    matchJob.mockResolvedValue([
      { profileId: "p1", workerId: "w1", shiftId: "s1" },
    ]);
    notify.mockResolvedValue(false);
    await matchPostedJob("j1");
    expect(notify).toHaveBeenCalledTimes(1);
    expect(marked).toEqual([]);
  });
});

describe("pricing posted work matching missed (Codex review)", () => {
  it("prices each job with an open shift that has no price, and goes on past one that fails", async () => {
    openShifts.push(
      { id: "s1", job_id: "j1", shift_pay: null },
      { id: "s2", job_id: "j1", shift_pay: null },
      { id: "s3", job_id: "j2", shift_pay: { shift_id: "s3" } },
      { id: "s4", job_id: "j3", shift_pay: null },
    );
    matchJob.mockImplementation(async (_client, jobId: string) => {
      if (jobId === "j1") throw new Error("down");
      return [];
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await priceUnpricedWork()).toBe(1);
    expect(matchJob.mock.calls.map((call) => call[1])).toEqual(["j1", "j3"]);
  });

  it("does nothing when every open shift has its price", async () => {
    openShifts.push({ id: "s3", job_id: "j2", shift_pay: { shift_id: "s3" } });
    expect(await priceUnpricedWork()).toBe(0);
    expect(matchJob).not.toHaveBeenCalled();
  });
});
