import { beforeEach, describe, expect, it, vi } from "vitest";

import { checkCallouts } from "./callouts";

const {
  flagged,
  reset,
  notifyCalloutUnfilled,
  offerOpenCallouts,
  priceUnpricedWork,
  sendMissedJobEmails,
} = vi.hoisted(() => ({
  flagged: [] as {
    job_id: string;
    shift_id: string;
    waited_minutes: number;
    reach: number;
  }[],
  reset: vi.fn(),
  notifyCalloutUnfilled: vi.fn(),
  offerOpenCallouts: vi.fn(),
  priceUnpricedWork: vi.fn(),
  sendMissedJobEmails: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => ({ data: flagged, error: null }),
    from: () => ({
      update: (values: unknown) => ({
        eq: async (_column: string, id: string) => {
          reset(id, values);
          return { error: null };
        },
      }),
    }),
  }),
}));
vi.mock("./booking-notices", () => ({
  notifyCalloutUnfilled,
  sendMissedJobEmails,
}));
vi.mock("./matching", () => ({ offerOpenCallouts, priceUnpricedWork }));

beforeEach(() => {
  flagged.length = 0;
  reset.mockReset();
  notifyCalloutUnfilled.mockReset();
  offerOpenCallouts.mockReset().mockResolvedValue(0);
  priceUnpricedWork.mockReset().mockResolvedValue(0);
  sendMissedJobEmails.mockReset().mockResolvedValue(0);
});

describe("checkCallouts", () => {
  it("flags a call-out again when not everyone could be told (Audit 04)", async () => {
    flagged.push(
      { job_id: "j1", shift_id: "s1", waited_minutes: 20, reach: 4 },
      { job_id: "j2", shift_id: "s2", waited_minutes: 25, reach: 0 },
    );
    notifyCalloutUnfilled
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    expect(await checkCallouts()).toEqual({
      priced: 0,
      offered: 0,
      emailed: 0,
      flagged: 2,
    });
    expect(notifyCalloutUnfilled).toHaveBeenCalledWith("j1", "s1", 20, 4);
    expect(notifyCalloutUnfilled).toHaveBeenCalledWith("j2", "s2", 25, 0);
    expect(reset).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenCalledWith("j2", { callout_alerted_at: null });
  });

  it("offers open call-outs to anyone not yet told first (Audit 05)", async () => {
    offerOpenCallouts.mockResolvedValue(3);
    expect(await checkCallouts()).toEqual({
      priced: 0,
      offered: 3,
      emailed: 0,
      flagged: 0,
    });
  });

  it("still flags call-outs when they couldn't be offered again", async () => {
    offerOpenCallouts.mockRejectedValue(new Error("down"));
    flagged.push({
      job_id: "j1",
      shift_id: "s1",
      waited_minutes: 20,
      reach: 1,
    });
    notifyCalloutUnfilled.mockResolvedValue(true);
    expect(await checkCallouts()).toEqual({
      priced: 0,
      offered: null,
      emailed: 0,
      flagged: 1,
    });
    expect(notifyCalloutUnfilled).toHaveBeenCalledWith("j1", "s1", 20, 1);
  });

  it("prices posted work matching missed, and goes on if it can't (Codex review)", async () => {
    priceUnpricedWork.mockResolvedValue(2);
    expect(await checkCallouts()).toMatchObject({ priced: 2 });
    priceUnpricedWork.mockRejectedValue(new Error("down"));
    offerOpenCallouts.mockResolvedValue(1);
    expect(await checkCallouts()).toEqual({
      priced: null,
      offered: 1,
      emailed: 0,
      flagged: 0,
    });
  });

  it("sends a business's emails that couldn't be saved at the time, and goes on if it can't (Codex re-check)", async () => {
    sendMissedJobEmails.mockResolvedValue(2);
    expect(await checkCallouts()).toMatchObject({ emailed: 2 });
    sendMissedJobEmails.mockRejectedValue(new Error("down"));
    flagged.push({
      job_id: "j1",
      shift_id: "s1",
      waited_minutes: 20,
      reach: 1,
    });
    notifyCalloutUnfilled.mockResolvedValue(true);
    expect(await checkCallouts()).toEqual({
      priced: 0,
      offered: 0,
      emailed: null,
      flagged: 1,
    });
  });
});
