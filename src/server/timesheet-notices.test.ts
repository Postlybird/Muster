import { beforeEach, describe, expect, it, vi } from "vitest";

import { notifyResolved, notifyTimesheetsReady } from "./timesheet-notices";

// A stand-in for the database's timesheets: `db.rows`, read by id and
// changed by the filters given, or every read fails while `db.reads` is an
// error.
type Row = Record<string, unknown>;
const { db, jobContacts, notify, notifyJobContact } = vi.hoisted(() => ({
  db: { rows: [] as Row[], reads: null as Error | null },
  jobContacts: vi.fn(),
  notify: vi.fn(),
  notifyJobContact: vi.fn(),
}));

function updating(values: Row) {
  const filters: ((row: Row) => boolean)[] = [];
  const run = async () => {
    const hit = db.rows.filter((row) => filters.every((test) => test(row)));
    for (const row of hit) Object.assign(row, values);
    return { data: hit.map((row) => ({ id: row.id })), error: null };
  };
  const chain = {
    eq: (column: string, value: unknown) => {
      filters.push((row) => row[column] === value);
      return chain;
    },
    is: (column: string, value: unknown) => {
      filters.push((row) => (row[column] ?? null) === value);
      return chain;
    },
    in: (column: string, values: unknown[]) => {
      filters.push((row) => values.includes(row[column]));
      return chain;
    },
    select: run,
    then: (done: (value: unknown) => unknown) => run().then(done),
  };
  return chain;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        in: async (_column: string, ids: string[]) =>
          db.reads
            ? { data: null, error: { message: db.reads.message } }
            : {
                data: db.rows.filter((row) => ids.includes(row.id as string)),
                error: null,
              },
      }),
      update: updating,
    }),
  }),
}));
vi.mock("./notifications", () => ({
  jobContacts,
  notify,
  notifyAdmins: vi.fn(),
  notifyJobContact,
}));
vi.mock("./settings", () => ({ getAllSettings: vi.fn() }));

/** Hannah's hours at a Sydney site, as `values` changes them. */
function hours(values: Row = {}): Row {
  return {
    id: "t1",
    start_at: "2026-12-17T22:00:00Z",
    finish_at: "2026-12-18T06:00:00Z",
    break_minutes: 30,
    status: "approved",
    resolution: "Checked with the supervisor.",
    workers: {
      profile_id: "worker-profile",
      preferred_name: null,
      legal_first_name: "Hannah",
      legal_last_name: "Schmidt",
    },
    jobs: {
      posted_by: "business-profile",
      business_id: "b1",
      categories: { name: "Commercial cleaner" },
      sites: { name: "Depot", state: "NSW" },
      businesses: { trading_name: "Westside Cleaning", legal_name: "" },
    },
    assignments: { shifts: { starts_at: "2026-12-17T22:00:00Z" } },
    approve_by: "2026-12-19T06:00:00Z",
    recorded_finish: "2026-12-18T06:00:00Z",
    business_notified_at: null,
    ...values,
  };
}

/** A query settled as hours worked. */
function settled() {
  db.reads = null;
  db.rows = [hours()];
}

// Codex focused re-check (62): a message about a settled query that
// couldn't be saved was lost without anyone knowing, so our team is told
// who to tell themselves.
describe("telling both sides how a query was settled", () => {
  beforeEach(() => {
    settled();
    notify.mockReset().mockResolvedValue(true);
    notifyJobContact.mockReset().mockResolvedValue(true);
  });

  // Codex follow-up (71): the business's side goes to whoever looks after
  // the job now, so a manager who has left isn't the only one asked.
  it("tells the worker, and whoever looks after the job at the business", async () => {
    expect(await notifyResolved("t1")).toEqual([]);
    expect(notify.mock.calls.map(([key, to]) => [key, to])).toEqual([
      ["query_settled_worker", "worker-profile"],
    ]);
    expect(notifyJobContact.mock.calls.map(([key, to]) => [key, to])).toEqual([
      [
        "query_settled_business",
        { postedBy: "business-profile", businessId: "b1" },
      ],
    ]);
  });

  it("says who couldn't be told when their message isn't saved", async () => {
    notify.mockResolvedValue(false);
    expect(await notifyResolved("t1")).toEqual(["worker"]);
    notify.mockResolvedValue(true);
    notifyJobContact.mockResolvedValue(false);
    expect(await notifyResolved("t1")).toEqual(["business"]);
    notify.mockResolvedValue(false);
    expect(await notifyResolved("t1")).toEqual(["worker", "business"]);
  });

  it("says neither was told when the timesheet can't be read", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    db.reads = new Error("timeout");
    expect(await notifyResolved("t1")).toEqual(["worker", "business"]);
    expect(notify).not.toHaveBeenCalled();
    expect(notifyJobContact).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});

// Codex's review of the follow-up (74): the "hours ready" message was
// lost when the business's team couldn't be looked up or the message
// couldn't be saved, as the hours were marked told first.
describe("telling the business hours are ready to approve", () => {
  beforeEach(() => {
    db.reads = null;
    db.rows = [hours({ status: "submitted" })];
    notify.mockReset().mockResolvedValue(true);
    jobContacts.mockReset().mockResolvedValue(["business-profile"]);
  });

  it("tells whoever looks after the job, once, and marks the hours told", async () => {
    expect(await notifyTimesheetsReady()).toBe(1);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0]).toBe("timesheets_ready");
    expect(notify.mock.calls[0]![1]).toBe("business-profile");
    expect(db.rows[0]!.business_notified_at).not.toBeNull();
    expect(await notifyTimesheetsReady()).toBe(0);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("tries again next time when the team couldn't be looked up", async () => {
    jobContacts.mockResolvedValueOnce(null);
    expect(await notifyTimesheetsReady()).toBe(0);
    expect(notify).not.toHaveBeenCalled();
    expect(db.rows[0]!.business_notified_at).toBeNull();

    expect(await notifyTimesheetsReady()).toBe(1);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(db.rows[0]!.business_notified_at).not.toBeNull();
  });

  it("tries again for an owner whose message wasn't saved, with keys that stop a repeat for the other", async () => {
    jobContacts.mockResolvedValue(["owner-1", "owner-2"]);
    notify.mockImplementation(async (_key, person) => person === "owner-1");
    expect(await notifyTimesheetsReady()).toBe(0);
    expect(db.rows[0]!.business_notified_at).toBeNull();

    notify.mockResolvedValue(true);
    expect(await notifyTimesheetsReady()).toBe(1);
    expect(db.rows[0]!.business_notified_at).not.toBeNull();
    const keys = notify.mock.calls.map(
      ([, person, , options]) =>
        `${person} ${(options as { dedupeKey: string }).dedupeKey}`,
    );
    // The first owner's second message has the first's key, so the
    // database keeps only the first (src/server/notifications.ts).
    expect(keys).toHaveLength(4);
    expect(keys[2]).toBe(keys[0]);
    expect(keys[3]).toBe(keys[1]);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it("puts the hours back when they can't be read", async () => {
    db.reads = new Error("timeout");
    await expect(notifyTimesheetsReady()).rejects.toThrow("timeout");
    expect(db.rows[0]!.business_notified_at).toBeNull();
  });
});
