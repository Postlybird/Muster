import { beforeEach, describe, expect, it, vi } from "vitest";

import { logAccess } from "./audit";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc }),
}));
vi.mock("./request", () => ({
  requestClientInfo: async () => ({ ip: "203.0.113.7", userAgent: "Test" }),
}));

describe("logging a view of a personal record", () => {
  beforeEach(() => rpc.mockReset());

  it("says the entry was written", async () => {
    rpc.mockResolvedValue({ error: null });
    await expect(
      logAccess("view_worker", "workers", "worker-1", "profile-1", {
        documents: ["photo"],
      }),
    ).resolves.toBe(true);
    expect(rpc).toHaveBeenCalledWith(
      "log_access_event",
      expect.objectContaining({
        p_action: "view_worker",
        p_record_id: "worker-1",
        p_subject_profile_id: "profile-1",
        p_context: { documents: ["photo"] },
        p_ip: "203.0.113.7",
      }),
    );
  });

  it("says when it wasn't, so the record isn't shown", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValue({ error: { message: "The database is down" } });
    await expect(
      logAccess("view_worker", "workers", "worker-1", "profile-1"),
    ).resolves.toBe(false);
    expect(quiet).toHaveBeenCalled();
    quiet.mockRestore();
  });
});
