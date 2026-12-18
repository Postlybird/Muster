import { beforeEach, describe, expect, it, vi } from "vitest";

import { reviewIdentity, reviewTicket } from "./actions";

const { deleteDueIdFiles, notify, saveError, steps } = vi.hoisted(() => ({
  deleteDueIdFiles: vi.fn(),
  notify: vi.fn(),
  saveError: { current: null as null | { message: string } },
  steps: [] as string[],
}));

const ROWS: Record<string, object> = {
  workers: { id: "w1", profile_id: "p1", status: "pending" },
  identity_checks: { id: "ic1", status: "pending" },
  worker_credentials: {
    id: "c1",
    worker_id: "w1",
    credential_types: { name: "National Police Check", kind: "police_check" },
  },
};

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  requireAdmin: async () => ({ id: "admin-me" }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: ROWS[table] }) }),
      }),
      update: () => ({
        eq: async () => {
          steps.push(`save ${table}`);
          return { error: saveError.current };
        },
      }),
    }),
    rpc: async (fn: string) => {
      steps.push(fn);
      return { error: saveError.current };
    },
  }),
}));
vi.mock("@/server/id-files", () => ({ deleteDueIdFiles }));
vi.mock("@/server/notifications", () => ({ notify }));
vi.mock("@/server/matching", () => ({ refreshWorkerMatches: vi.fn() }));
vi.mock("@/server/settings", () => ({ getAllSettings: vi.fn() }));

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

const IDLE = { status: "idle" } as never;
const APPROVE_ID = form({ decision: "approve", document_reference: "7731" });

describe("checking ID files (Audit 05)", () => {
  beforeEach(() => {
    steps.length = 0;
    saveError.current = null;
    notify.mockReset();
    deleteDueIdFiles.mockReset().mockImplementation(async () => {
      steps.push("delete files");
      return { deleted: 2, left: 0 };
    });
  });

  it("saves the decision first, then deletes the images", async () => {
    await expect(reviewIdentity("w1", IDLE, APPROVE_ID)).resolves.toEqual({
      status: "success",
      message: "ID verified. The images have been deleted.",
    });
    expect(steps).toEqual(["save identity_checks", "delete files"]);
    expect(deleteDueIdFiles).toHaveBeenCalledWith({
      workerId: "w1",
      kinds: ["id-document", "selfie"],
    });
  });

  it("keeps the decision when the images can't be deleted yet, and says so", async () => {
    deleteDueIdFiles.mockResolvedValue({ deleted: 0, left: 2 });
    await expect(
      reviewIdentity(
        "w1",
        IDLE,
        form({ decision: "reject", reason: "Blurry" }),
      ),
    ).resolves.toEqual({
      status: "success",
      message:
        "ID rejected. We couldn't delete the images yet; we'll try again every hour.",
    });
    expect(notify).toHaveBeenCalledWith(
      "id_rejected",
      "p1",
      { reason: "Blurry" },
      { url: "/worker/onboarding/identity" },
    );
  });

  it("deletes nothing when the decision isn't saved", async () => {
    saveError.current = { message: "Unavailable" };
    await expect(reviewIdentity("w1", IDLE, APPROVE_ID)).resolves.toMatchObject(
      { status: "error" },
    );
    expect(deleteDueIdFiles).not.toHaveBeenCalled();
  });

  it("deletes a police certificate after the check, and says when it couldn't", async () => {
    deleteDueIdFiles.mockResolvedValue({ deleted: 0, left: null });
    await expect(
      reviewTicket("w1", "c1", IDLE, form({ decision: "approve" })),
    ).resolves.toEqual({
      status: "success",
      message:
        "National Police Check verified. We couldn't delete the certificate yet; we'll try again every hour.",
    });
    expect(steps[0]).toBe("review_worker_credential");
    expect(deleteDueIdFiles).toHaveBeenCalledWith({
      workerId: "w1",
      kinds: ["ticket"],
    });
  });
});
