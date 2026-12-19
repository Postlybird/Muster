import { beforeEach, describe, expect, it, vi } from "vitest";

import { notifyResolved } from "./timesheet-notices";

// A stand-in for the database: the settled timesheet is `sheet.current`,
// or the read fails when that's an error.
const { notify, notifyJobContact, sheet } = vi.hoisted(() => ({
  notify: vi.fn(),
  notifyJobContact: vi.fn(),
  sheet: { current: null as Record<string, unknown> | Error | null },
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        in: async () =>
          sheet.current instanceof Error
            ? { data: null, error: { message: sheet.current.message } }
            : { data: sheet.current ? [sheet.current] : [], error: null },
      }),
    }),
  }),
}));
vi.mock("./notifications", () => ({
  notify,
  notifyAdmins: vi.fn(),
  notifyJobContact,
}));
vi.mock("./settings", () => ({ getAllSettings: vi.fn() }));

/** A query settled as hours worked, at a Sydney site. */
function settled() {
  sheet.current = {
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
  };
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
    sheet.current = new Error("timeout");
    expect(await notifyResolved("t1")).toEqual(["worker", "business"]);
    expect(notify).not.toHaveBeenCalled();
    expect(notifyJobContact).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});
