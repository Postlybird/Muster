import { beforeEach, describe, expect, it, vi } from "vitest";

import { resolveTimesheet } from "./actions";

const { costTimesheetsWith, notifyResolved, redirect, reliability, steps } =
  vi.hoisted(() => ({
    costTimesheetsWith: vi.fn(),
    notifyResolved: vi.fn(),
    redirect: vi.fn(),
    reliability: vi.fn(),
    steps: [] as string[],
  }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/lib/auth", () => ({
  requireAdmin: async () => ({ id: "admin-me" }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (fn: string) => {
      steps.push(fn);
      return { error: null };
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { worker_id: "w1" } }),
        }),
      }),
    }),
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/timesheet-costing", () => ({ costTimesheetsWith }));
vi.mock("@/server/settings", () => ({ getAllSettings: async () => ({}) }));
vi.mock("@/server/reliability", () => ({ refreshReliability: reliability }));
vi.mock("@/server/timesheet-notices", () => ({
  flagShortRests: vi.fn(),
  notifyAutoApproved: vi.fn(),
  notifyResolved,
  notifyTimesheetsReady: vi.fn(),
  notifyUnderpaid: vi.fn(),
}));

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

const IDLE = { status: "idle" } as never;
const NOT_WORKED = form({
  outcome: "not_worked",
  note: "Checked with the supervisor.",
});

// Codex re-check (51): the decision is saved first, so a costing that fails
// after it mustn't stop the worker and the business being told.
describe("settling a query about hours", () => {
  beforeEach(() => {
    steps.length = 0;
    redirect.mockReset();
    notifyResolved.mockReset().mockImplementation(async () => {
      steps.push("tell both sides");
      return [];
    });
    costTimesheetsWith.mockReset().mockImplementation(async () => {
      steps.push("cost");
      return { costed: 1, shortRests: [], underpaid: [] };
    });
    reliability.mockReset().mockImplementation(async () => {
      steps.push("reliability");
    });
  });

  it("costs the hours, then tells both sides", async () => {
    await resolveTimesheet("t1", {} as never, IDLE, NOT_WORKED);
    expect(steps).toEqual([
      "resolve_timesheet",
      "cost",
      "tell both sides",
      "reliability",
    ]);
    expect(redirect).toHaveBeenCalledWith("/admin/queues?resolved=1");
  });

  it("tells both sides even when costing fails, which the timesheets job does again", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    costTimesheetsWith.mockImplementation(async () => {
      steps.push("cost");
      throw new Error("Couldn't save costs: timeout");
    });
    await resolveTimesheet("t1", {} as never, IDLE, NOT_WORKED);
    expect(steps).toEqual([
      "resolve_timesheet",
      "cost",
      "tell both sides",
      "reliability",
    ]);
    expect(notifyResolved).toHaveBeenCalledTimes(1);
    expect(notifyResolved).toHaveBeenCalledWith("t1");
    expect(redirect).toHaveBeenCalledWith("/admin/queues?resolved=1");
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  // Codex focused re-check (62): our team is told who to tell themselves.
  it("says who couldn't be told", async () => {
    notifyResolved.mockResolvedValue(["business"]);
    await resolveTimesheet("t1", {} as never, IDLE, NOT_WORKED);
    expect(redirect).toHaveBeenCalledWith(
      "/admin/queues?resolved=1&untold=business",
    );
  });

  // Codex follow-up (71): a failure after the messages doesn't lose that.
  it("still says who couldn't be told when reliability can't be refreshed", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    notifyResolved.mockResolvedValue(["worker"]);
    reliability.mockRejectedValue(new Error("Couldn't load bookings"));
    await resolveTimesheet("t1", {} as never, IDLE, NOT_WORKED);
    expect(redirect).toHaveBeenCalledWith(
      "/admin/queues?resolved=1&untold=worker",
    );
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});
