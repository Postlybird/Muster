import { describe, expect, it } from "vitest";

import { devicesIn } from "./this-device";

describe("the devices a sign-out takes off (Codex re-check)", () => {
  it("reads the cookie's one device and the page's list", () => {
    expect(devicesIn('{"web":"https://push.example/1"}')).toEqual([
      { web: "https://push.example/1" },
    ]);
    expect(
      devicesIn('[{"app":"phone-token-1"},{"web":"https://push.example/2"}]'),
    ).toEqual([{ app: "phone-token-1" }, { web: "https://push.example/2" }]);
  });

  it("ignores anything else, and takes at most three", () => {
    expect(devicesIn(null)).toEqual([]);
    expect(devicesIn("")).toEqual([]);
    expect(devicesIn("not json")).toEqual([]);
    expect(devicesIn("[]")).toEqual([]);
    expect(devicesIn('[null, 7, {"web": 7}, {"app": ""}]')).toEqual([]);
    expect(devicesIn(JSON.stringify({ app: "x".repeat(4097) }))).toEqual([]);
    expect(
      devicesIn(JSON.stringify([1, 2, 3, 4].map((n) => ({ app: `t${n}` })))),
    ).toEqual([{ app: "t1" }, { app: "t2" }, { app: "t3" }]);
  });
});
