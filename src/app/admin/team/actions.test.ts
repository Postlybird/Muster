import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetAuthenticator } from "./actions";

const { logAccess, listFactors, deleteFactor, steps } = vi.hoisted(() => ({
  logAccess: vi.fn(),
  listFactors: vi.fn(),
  deleteFactor: vi.fn(),
  steps: [] as string[],
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  requireAdmin: async () => ({ id: "admin-me" }),
}));
vi.mock("@/server/audit", () => ({ logAccess }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { role: "admin" } }),
        }),
      }),
    }),
    auth: { admin: { mfa: { listFactors, deleteFactor } } },
  }),
}));

const TWO_APPS = {
  data: { factors: [{ id: "factor-1" }, { id: "factor-2" }] },
  error: null,
};

describe("resetting another admin's authenticator app", () => {
  beforeEach(() => {
    steps.length = 0;
    logAccess.mockReset().mockImplementation(async (action: string) => {
      steps.push(action);
      return true;
    });
    listFactors.mockReset().mockResolvedValue(TWO_APPS);
    deleteFactor
      .mockReset()
      .mockImplementation(async ({ id }: { id: string }) => {
        steps.push(`remove ${id}`);
        return { error: null };
      });
  });

  it("records that it started, removes the app, then records that it finished", async () => {
    await expect(resetAuthenticator("admin-other")).resolves.toEqual({
      status: "success",
      message: "Reset. They'll set up their app again next time they sign in.",
    });
    expect(steps).toEqual([
      "reset_authenticator",
      "remove factor-1",
      "remove factor-2",
      "reset_authenticator_finished",
    ]);
    for (const action of [
      "reset_authenticator",
      "reset_authenticator_finished",
    ]) {
      expect(logAccess).toHaveBeenCalledWith(
        action,
        "auth.mfa_factors",
        "admin-other",
        "admin-other",
        { factors: 2 },
      );
    }
  });

  it("says so when it can't record that it finished (Audit 05)", async () => {
    logAccess.mockImplementation(async (action: string) => {
      steps.push(action);
      return action === "reset_authenticator";
    });
    await expect(resetAuthenticator("admin-other")).resolves.toEqual({
      status: "success",
      message:
        "Reset. They'll set up their app again next time they sign in. We couldn't record that it finished, so the history only says it started.",
    });
    expect(steps).toEqual([
      "reset_authenticator",
      "remove factor-1",
      "remove factor-2",
      "reset_authenticator_finished",
    ]);
  });

  it("changes nothing when the record can't be written", async () => {
    logAccess.mockResolvedValue(false);
    await expect(resetAuthenticator("admin-other")).resolves.toEqual({
      status: "error",
      message:
        "We couldn't record the reset, so nothing was changed. Try again in a moment.",
    });
    expect(deleteFactor).not.toHaveBeenCalled();
  });

  it("records that it didn't finish, and says so", async () => {
    deleteFactor.mockImplementation(async ({ id }: { id: string }) => {
      steps.push(`remove ${id}`);
      return { error: id === "factor-2" ? { message: "Unavailable" } : null };
    });
    await expect(resetAuthenticator("admin-other")).resolves.toMatchObject({
      status: "error",
      message: "Couldn't reset it. Please try again.",
    });
    expect(steps).toEqual([
      "reset_authenticator",
      "remove factor-1",
      "remove factor-2",
      "reset_authenticator_failed",
    ]);
    expect(logAccess).toHaveBeenLastCalledWith(
      "reset_authenticator_failed",
      "auth.mfa_factors",
      "admin-other",
      "admin-other",
      { factors: 2, removed: 1 },
    );
  });

  it("can't reset your own, and stops if the apps can't be loaded", async () => {
    await expect(resetAuthenticator("admin-me")).resolves.toMatchObject({
      status: "error",
    });
    listFactors.mockResolvedValue({ data: null, error: { message: "Down" } });
    await expect(resetAuthenticator("admin-other")).resolves.toMatchObject({
      status: "error",
      message: "Couldn't load their authenticator app.",
    });
    expect(logAccess).not.toHaveBeenCalled();
    expect(deleteFactor).not.toHaveBeenCalled();
  });
});
