import { beforeEach, describe, expect, it, vi } from "vitest";

import { deleteDueIdFiles } from "./id-files";

type File = { bucket: string; path: string; due_at: string };

const { rpc, remove, stored } = vi.hoisted(() => ({
  rpc: vi.fn(),
  remove: vi.fn(),
  stored: [] as File[],
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc,
    storage: {
      from: (bucket: string) => ({
        remove: (paths: string[]) => remove(bucket, paths),
      }),
    },
  }),
}));

const file = (bucket: string, path: string): File => ({
  bucket,
  path,
  due_at: "2026-12-16T00:00:00Z",
});

/** Storage that deletes what it's given, unless told to fail. */
function storage(failing: string[] = []) {
  remove.mockImplementation(async (bucket: string, paths: string[]) => {
    if (failing.includes(bucket)) {
      return { data: null, error: { message: "Storage is down" } };
    }
    const gone = stored.filter(
      (f) => f.bucket === bucket && paths.includes(f.path),
    );
    for (const f of gone) stored.splice(stored.indexOf(f), 1);
    return { data: gone.map((f) => ({ name: f.path })), error: null };
  });
}

describe("deleting the ID files that are due", () => {
  beforeEach(() => {
    stored.length = 0;
    rpc
      .mockReset()
      .mockImplementation(async (fn: string) =>
        fn === "id_files_to_delete"
          ? { data: [...stored], error: null }
          : { data: null, error: null },
      );
    remove.mockReset();
  });

  it("deletes them in batches, records it, and says nothing's left", async () => {
    for (let i = 0; i < 150; i++)
      stored.push(file("identity", `w1/selfie-${i}.png`));
    stored.push(file("worker-photos", "w1/photo-1.png"));
    storage();

    await expect(deleteDueIdFiles({ workerId: "w1" })).resolves.toEqual({
      deleted: 151,
      left: 0,
    });
    expect(remove).toHaveBeenCalledTimes(3);
    expect(rpc).toHaveBeenCalledWith("id_files_to_delete", {
      p_worker_id: "w1",
      p_kinds: [],
    });
    expect(rpc).toHaveBeenCalledWith("finish_id_file_deletions", {
      p_worker_id: "w1",
    });
  });

  it("says what's left when Storage fails, still recording what went", async () => {
    stored.push(
      file("identity", "w1/id-document-1.png"),
      file("worker-photos", "w1/photo-1.png"),
    );
    storage(["worker-photos"]);

    await expect(deleteDueIdFiles()).resolves.toEqual({ deleted: 1, left: 1 });
    expect(rpc).toHaveBeenCalledWith("finish_id_file_deletions", {
      p_worker_id: undefined,
    });
  });

  it("counts only the kinds just checked", async () => {
    stored.push(
      file("identity", "w1/citizenship-1.png"),
      file("identity", "w1/selfie-1.png"),
    );
    storage(["identity"]);

    await expect(
      deleteDueIdFiles({ workerId: "w1", kinds: ["id-document", "selfie"] }),
    ).resolves.toEqual({ deleted: 0, left: 1 });
  });

  it("deletes nothing and can't say what's left when the list can't be read", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Unavailable" } });

    await expect(deleteDueIdFiles()).resolves.toEqual({
      deleted: 0,
      left: null,
    });
    expect(remove).not.toHaveBeenCalled();
  });
});
