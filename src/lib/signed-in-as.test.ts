import { createChunks, stringToBase64URL } from "@supabase/ssr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { signedInNow } from "./signed-in-as";

// The session cookie as Supabase writes it, for this project's address.
const NAME = "sb-127-auth-token";

function browserWith(cookies: { name: string; value: string }[]) {
  vi.stubGlobal("document", {
    cookie: cookies
      .map(({ name, value }) => `${name}=${encodeURIComponent(value)}`)
      .join("; "),
  });
}

function sessionCookies(session: object) {
  return createChunks(
    NAME,
    `base64-${stringToBase64URL(JSON.stringify(session))}`,
  );
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("signedInNow", () => {
  it("reads who is signed in from the session cookie", async () => {
    browserWith([
      { name: "notify-device", value: "{}" },
      ...sessionCookies({ access_token: "a", user: { id: "fatima" } }),
    ]);
    await expect(signedInNow()).resolves.toBe("fatima");
  });

  it("reads one split into parts, as a long session is", async () => {
    const cookies = sessionCookies({
      access_token: "a",
      user: { id: "hannah", user_metadata: { note: "x".repeat(5_000) } },
    });
    expect(cookies.length).toBeGreaterThan(1);
    browserWith(cookies);
    await expect(signedInNow()).resolves.toBe("hannah");
  });

  it("says nobody when there's no session cookie", async () => {
    browserWith([{ name: "notify-device", value: "{}" }]);
    await expect(signedInNow()).resolves.toBeNull();
  });

  it("says it can't tell when the cookie can't be read", async () => {
    browserWith([{ name: NAME, value: "base64-not json" }]);
    await expect(signedInNow()).resolves.toBeUndefined();
    browserWith(sessionCookies({ access_token: "a" }));
    await expect(signedInNow()).resolves.toBeUndefined();
  });
});
