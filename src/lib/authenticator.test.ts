import { describe, expect, it } from "vitest";

import { appStatus } from "./authenticator";

describe("whether an admin has an authenticator app", () => {
  it("is set up once an app has been confirmed with a code", () => {
    expect(
      appStatus({
        data: { factors: [{ status: "unverified" }, { status: "verified" }] },
        error: null,
      }),
    ).toBe("set_up");
  });

  it("isn't set up with no app, or one never confirmed", () => {
    expect(appStatus({ data: { factors: [] }, error: null })).toBe(
      "not_set_up",
    );
    expect(
      appStatus({ data: { factors: [{ status: "unverified" }] }, error: null }),
    ).toBe("not_set_up");
  });

  it("is unknown when Supabase couldn't say, never 'not set up'", () => {
    expect(
      appStatus({ data: null, error: new Error("Service unavailable") }),
    ).toBe("unknown");
    expect(
      appStatus({ data: { factors: [] }, error: new Error("Timed out") }),
    ).toBe("unknown");
  });
});
