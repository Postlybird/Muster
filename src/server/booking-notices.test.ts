import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  notifyFirstApplicant,
  notifyIfFilled,
  sendMissedJobEmails,
} from "./booking-notices";

// A stand-in for the database: the job is `job.current`, and every update
// is kept, with its filters, in `updates`.
type Update = { values: Record<string, unknown>; filters: unknown[][] };
const { due, job, notify, updates } = vi.hoisted(() => ({
  due: {
    current: { data: [], error: null } as {
      data: { job_id: string; kind: string }[] | null;
      error: { message: string } | null;
    },
  },
  job: { current: null as Record<string, unknown> | null },
  notify: vi.fn(),
  updates: [] as Update[],
}));

function table() {
  const filters: unknown[][] = [];
  const chain = {
    select: () => chain,
    update: (values: Record<string, unknown>) => {
      updates.push({ values, filters });
      return chain;
    },
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return chain;
    },
    is: (column: string, value: unknown) => {
      filters.push([column, value]);
      return chain;
    },
    maybeSingle: async () => ({ data: job.current, error: null }),
    then: (done: (value: unknown) => unknown) =>
      done({ data: null, error: null }),
  };
  return chain;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: table,
    rpc: async (name: string) =>
      name === "job_emails_due" ? due.current : { data: null, error: null },
  }),
}));
vi.mock("./notifications", () => ({ notify, notifyAdmins: vi.fn() }));
vi.mock("./settings", () => ({ getAllSettings: vi.fn() }));

/** A job at a Sydney site, with one shift on Friday 18 Dec at 9:00 am. */
function postedJob(changes: Record<string, unknown> = {}) {
  job.current = {
    id: "j1",
    posted_by: "p1",
    business_id: "b1",
    first_applicant_emailed_at: null,
    filled_emailed_at: null,
    categories: { name: "Commercial cleaner" },
    sites: { name: "Depot", suburb: "Blacktown", state: "NSW" },
    businesses: { trading_name: "Westside Cleaning", legal_name: "" },
    shifts: [
      {
        id: "s1",
        starts_at: "2026-12-17T22:00:00Z",
        ends_at: "2026-12-18T06:00:00Z",
        status: "open",
      },
    ],
    ...changes,
  };
}

const filled = [
  {
    id: "s1",
    starts_at: "2026-12-17T22:00:00Z",
    ends_at: "2026-12-18T06:00:00Z",
    status: "filled",
  },
];

beforeEach(() => {
  // Two days before the shift: the all-booked email names a shift to come.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-16T00:00:00Z"));
  due.current = { data: [], error: null };
  job.current = null;
  updates.length = 0;
  notify.mockReset();
  notify.mockResolvedValue(true);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the first applicant's message (Codex review)", () => {
  it("is saved with a key before the job is marked told", async () => {
    postedJob();
    notify.mockImplementation(async () => {
      expect(updates).toEqual([]);
      return true;
    });
    await notifyFirstApplicant("j1");
    expect(notify).toHaveBeenCalledWith(
      "first_applicant",
      "p1",
      expect.objectContaining({ work: "Commercial cleaner", site: "Depot" }),
      {
        url: "/business/jobs/j1",
        dedupeKey: "first_applicant:j1",
        shiftIds: ["s1"],
      },
    );
    expect(updates).toEqual([
      {
        values: { first_applicant_emailed_at: expect.any(String) },
        filters: [
          ["id", "j1"],
          ["first_applicant_emailed_at", null],
        ],
      },
    ]);
  });

  it("leaves the job unmarked if it couldn't be saved, for the next applicant", async () => {
    postedJob();
    notify.mockResolvedValue(false);
    await notifyFirstApplicant("j1");
    expect(updates).toEqual([]);
  });

  it("isn't made again once the job is marked", async () => {
    postedJob({ first_applicant_emailed_at: "2026-12-16T00:00:00Z" });
    await notifyFirstApplicant("j1");
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("the message that every shift is booked (Codex review)", () => {
  it("waits for every shift to be booked", async () => {
    postedJob();
    await notifyIfFilled("j1");
    expect(notify).not.toHaveBeenCalled();
  });

  it("starts with the first booked shift still to come (Codex targeted re-check)", async () => {
    const started = {
      ...filled[0]!,
      id: "s0",
      starts_at: "2026-12-15T22:00:00Z",
      ends_at: "2026-12-16T06:00:00Z",
    };
    postedJob({ shifts: [started, ...filled] });
    await notifyIfFilled("j1");
    expect(notify).toHaveBeenCalledWith(
      "job_filled",
      "p1",
      expect.objectContaining({ start: "Fri 18 Dec at 9:00 am" }),
      expect.objectContaining({ shiftIds: ["s1"] }),
    );
  });

  it("isn't made once every booked shift has started", async () => {
    vi.setSystemTime(new Date("2026-12-17T23:00:00Z"));
    postedJob({ shifts: filled });
    await notifyIfFilled("j1");
    expect(notify).not.toHaveBeenCalled();
  });

  it("is saved with a key before the job is marked told", async () => {
    postedJob({ shifts: filled });
    notify.mockImplementation(async () => {
      expect(updates).toEqual([]);
      return true;
    });
    await notifyIfFilled("j1");
    expect(notify).toHaveBeenCalledWith(
      "job_filled",
      "p1",
      expect.objectContaining({ start: "Fri 18 Dec at 9:00 am" }),
      {
        url: "/business/jobs/j1",
        dedupeKey: "job_filled:j1",
        shiftIds: ["s1"],
      },
    );
    expect(updates).toEqual([
      {
        values: { filled_emailed_at: expect.any(String) },
        filters: [
          ["id", "j1"],
          ["filled_emailed_at", null],
        ],
      },
    ]);
  });

  it("leaves the job unmarked if it couldn't be saved, for the next booking", async () => {
    postedJob({ shifts: filled });
    notify.mockResolvedValue(false);
    await notifyIfFilled("j1");
    expect(updates).toEqual([]);
  });

  it("isn't made again once the job is marked", async () => {
    postedJob({ shifts: filled, filled_emailed_at: "2026-12-16T00:00:00Z" });
    await notifyIfFilled("j1");
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("emails missed when the worker applied or accepted (Codex re-check)", () => {
  it("sends each one due, with its key, and marks the job", async () => {
    postedJob({ shifts: filled });
    due.current = {
      data: [
        { job_id: "j1", kind: "first_applicant" },
        { job_id: "j1", kind: "job_filled" },
      ],
      error: null,
    };
    expect(await sendMissedJobEmails()).toBe(2);
    expect(notify.mock.calls.map((call) => call[3])).toEqual([
      {
        url: "/business/jobs/j1",
        dedupeKey: "first_applicant:j1",
        shiftIds: ["s1"],
      },
      {
        url: "/business/jobs/j1",
        dedupeKey: "job_filled:j1",
        shiftIds: ["s1"],
      },
    ]);
    expect(updates.map((update) => Object.keys(update.values))).toEqual([
      ["first_applicant_emailed_at"],
      ["filled_emailed_at"],
    ]);
  });

  it("says when it couldn't find them, so the job logs it", async () => {
    due.current = { data: null, error: { message: "down" } };
    await expect(sendMissedJobEmails()).rejects.toThrow("down");
    expect(notify).not.toHaveBeenCalled();
  });
});
