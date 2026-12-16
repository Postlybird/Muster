import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { prepareReviewAccount, reviewSignIn } from "./app-review";

// A stand-in for the database: each query answers with what the test set
// for "<table>.<select|insert|update|upsert>" (a list answers in turn), and
// every query asked is noted in `asked`.
type Answer = { data?: unknown; error?: unknown; count?: number };
const { answers, asked, auth, verifyOtp } = vi.hoisted(() => ({
  answers: new Map<string, Answer | Answer[]>(),
  asked: [] as { query: string; values?: unknown }[],
  auth: {
    generateLink: vi.fn(),
    createUser: vi.fn(),
    updateUserById: vi.fn(),
  },
  verifyOtp: vi.fn(),
}));

function answer(query: string): Answer {
  const set = answers.get(query);
  const next = Array.isArray(set) ? set.shift() : set;
  return { data: null, error: null, ...next };
}

function table(name: string) {
  let query: { query: string; values?: unknown } | undefined;
  const start = (op: string, values?: unknown) => {
    query = { query: `${name}.${op}`, values };
    asked.push(query);
    return chain;
  };
  const chain = {
    select: () => (query ? chain : start("select")),
    insert: (values: unknown) => start("insert", values),
    update: (values: unknown) => start("update", values),
    upsert: (values: unknown) => start("upsert", values),
    eq: () => chain,
    gte: () => chain,
    is: () => chain,
    maybeSingle: () => chain,
    then: (done: (value: Answer) => unknown) => done(answer(query!.query)),
  };
  return chain;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: table, auth: { admin: auth } }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { verifyOtp } }),
}));

const EMAIL = "reviewer@example.com";
const CODE = "135792";
const queries = () => asked.map((step) => step.query);

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.stubEnv("APP_REVIEW_EMAIL", EMAIL);
  vi.stubEnv("APP_REVIEW_CODE", CODE);
  answers.clear();
  asked.length = 0;
  vi.resetAllMocks();
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  // What's logged names the step, never the code.
  expect(JSON.stringify(logged.mock.calls)).not.toContain(CODE);
  logged.mockRestore();
  vi.unstubAllEnvs();
});

describe("a code typed for the reviewers' account", () => {
  beforeEach(() => {
    answers.set("settings.select", {
      data: { value: true, updated_at: "2026-12-16T00:00:00Z" },
    });
    answers.set("profiles.select", { data: { closed_at: null } });
    auth.generateLink.mockResolvedValue({
      data: { properties: { hashed_token: "hash" } },
      error: null,
    });
    verifyOtp.mockResolvedValue({ error: null });
  });

  it("signs them in with the right code, on the record", async () => {
    await expect(reviewSignIn(EMAIL, CODE)).resolves.toBe("signed_in");
    expect(asked).toContainEqual({
      query: "app_review_sign_ins.insert",
      values: { ok: true },
    });
  });

  it("counts a wrong code, and the tenth switches it off", async () => {
    answers.set("app_review_sign_ins.select", { count: 10 });
    await expect(reviewSignIn(EMAIL, "000000")).resolves.toBe("wrong");
    expect(queries()).toEqual([
      "settings.select",
      "app_review_sign_ins.insert",
      "app_review_sign_ins.select",
      "settings.update",
    ]);
    expect(auth.generateLink).not.toHaveBeenCalled();
  });

  it("doesn't answer a wrong code it couldn't count", async () => {
    answers.set("app_review_sign_ins.insert", { error: { message: "down" } });
    await expect(reviewSignIn(EMAIL, "000000")).resolves.toBe("unavailable");
  });

  it("says our side failed, not their code, and counts nothing", async () => {
    auth.generateLink.mockResolvedValueOnce({
      data: null,
      error: { message: "down" },
    });
    await expect(reviewSignIn(EMAIL, CODE)).resolves.toBe("unavailable");
    verifyOtp.mockResolvedValueOnce({ error: { code: "unexpected_failure" } });
    await expect(reviewSignIn(EMAIL, CODE)).resolves.toBe("unavailable");
    answers.set("settings.select", { error: { message: "down" } });
    await expect(reviewSignIn(EMAIL, CODE)).resolves.toBe("unavailable");
    expect(queries()).not.toContain("app_review_sign_ins.insert");
    expect(logged).toHaveBeenCalledWith(
      "Review sign-in couldn't sign in",
      expect.anything(),
    );

    // Trying again once it's back works.
    answers.set("settings.select", {
      data: { value: true, updated_at: "2026-12-16T00:00:00Z" },
    });
    await expect(reviewSignIn(EMAIL, CODE)).resolves.toBe("signed_in");
  });

  it("tells them when a reviewer deleted the account", async () => {
    answers.set("profiles.select", [
      { data: { closed_at: "2026-12-16T01:00:00Z" } },
      { data: { closed_at: null } },
    ]);
    await expect(reviewSignIn(EMAIL, CODE)).resolves.toBe("closed");
    expect(auth.generateLink).not.toHaveBeenCalled();
    // Blocked from signing in without being marked closed, the same.
    verifyOtp.mockResolvedValueOnce({ error: { code: "user_banned" } });
    await expect(reviewSignIn(EMAIL, CODE)).resolves.toBe("closed");
  });

  it("leaves anyone else, and the switched-off account, to the emailed code", async () => {
    await expect(reviewSignIn("someone@example.com", CODE)).resolves.toBe(
      "not_review",
    );
    answers.set("settings.select", { data: { value: false } });
    await expect(reviewSignIn(EMAIL, CODE)).resolves.toBe("not_review");
  });
});

describe("getting the reviewers' account ready", () => {
  beforeEach(() => {
    answers.set("profiles.select", { data: { id: "p1", role: "worker" } });
    answers.set("workers.select", {
      data: { id: "w1", status: "offboarded", onboarding_steps: [] },
    });
    answers.set("categories.select", { data: [{ id: "c1" }] });
    auth.updateUserById.mockResolvedValue({ error: null });
  });

  const EVERY_STEP = [
    "profiles.select",
    "profiles.update",
    "workers.select",
    "workers.update",
    "categories.select",
    "worker_categories.upsert",
    "availability_weekly.upsert",
  ];

  it("opens an account a reviewer deleted, as an unchecked worker", async () => {
    await expect(prepareReviewAccount()).resolves.toEqual({ ok: true });
    expect(queries()).toEqual(EVERY_STEP);
    expect(auth.updateUserById).toHaveBeenCalledWith("p1", {
      ban_duration: "none",
    });
    expect(asked[1].values).toMatchObject({ closed_at: null });
    expect(asked[3].values).toMatchObject({ status: "draft" });
  });

  it("says which step failed, and works when run again", async () => {
    answers.set("workers.update", [{ error: { message: "down" } }]);
    await expect(prepareReviewAccount()).resolves.toEqual({
      ok: false,
      error: "Couldn't get the reviewers' account ready (the quick sign-up).",
    });
    expect(queries()).not.toContain("availability_weekly.upsert");

    asked.length = 0;
    await expect(prepareReviewAccount()).resolves.toEqual({ ok: true });
    expect(queries()).toEqual(EVERY_STEP);
  });

  it("stops when it can't let the account sign in again", async () => {
    auth.updateUserById.mockResolvedValue({ error: { message: "down" } });
    await expect(prepareReviewAccount()).resolves.toMatchObject({
      ok: false,
      error: "Couldn't get the reviewers' account ready (letting it sign in).",
    });
    expect(queries()).toEqual(["profiles.select"]);
  });

  it("makes the account the first time", async () => {
    answers.set("profiles.select", [
      { data: null },
      { data: { id: "p1", role: "worker" } },
    ]);
    auth.createUser.mockResolvedValue({
      data: { user: { id: "p1" } },
      error: null,
    });
    await expect(prepareReviewAccount()).resolves.toEqual({ ok: true });
    expect(auth.createUser).toHaveBeenCalledWith(
      expect.objectContaining({ email: EMAIL, email_confirm: true }),
    );
  });

  it("won't take over someone who isn't a worker", async () => {
    answers.set("profiles.select", { data: { id: "p1", role: "admin" } });
    await expect(prepareReviewAccount()).resolves.toMatchObject({
      ok: false,
    });
    expect(auth.updateUserById).not.toHaveBeenCalled();
  });
});
