import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { pacer } from "./pacer";

describe("pacer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("lets at most so many through a second, in turn", async () => {
    const turn = pacer(8);
    const times: number[] = [];
    const all = Promise.all(
      Array.from({ length: 16 }, () =>
        turn().then(() => times.push(Date.now())),
      ),
    );
    await vi.runAllTimersAsync();
    await all;
    expect(times).toEqual(Array.from({ length: 16 }, (_, i) => i * 125));
  });

  it("says no, without taking a turn, when the next is too far off", async () => {
    const turn = pacer(2);
    expect(await turn(0)).toBe(true);
    // The next turn is half a second away.
    expect(await turn(100)).toBe(false);
    const next = turn(500);
    await vi.advanceTimersByTimeAsync(500);
    expect(await next).toBe(true);
    expect(Date.now()).toBe(500);
  });
});
