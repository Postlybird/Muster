import { describe, expect, it } from "vitest";

import { pickOutcome, shiftsLabel, takeOutcome } from "./bookings";

describe("taking work", () => {
  it("counts shifts in plain words", () => {
    expect(shiftsLabel(1)).toBe("1 shift");
    expect(shiftsLabel(5)).toBe("5 shifts");
  });

  it("confirms an application", () => {
    expect(takeOutcome("pick", ["applied", "applied"], 10)).toEqual({
      ok: true,
      message: "Applied for 2 shifts. We'll let you know if you're picked.",
    });
  });

  it("confirms a booking, and says which shifts didn't go through", () => {
    expect(takeOutcome("auto", ["booked", "full", "clash"], 10)).toEqual({
      ok: true,
      message:
        "You're booked on 1 shift. 1 shift had already filled up. 1 shift clashes with a shift you're already booked on.",
    });
  });

  it("says when other shifts would put one into overtime the business hasn't allowed", () => {
    expect(takeOutcome("auto", ["booked", "overtime"], 10)).toEqual({
      ok: true,
      message:
        "You're booked on 1 shift. With your other shifts that day or week, 1 shift would go into overtime, and the business hasn't opened it to that.",
    });
  });

  it("says when a shift leaves too little rest from another (owner, 16/12/2026)", () => {
    expect(takeOutcome("auto", ["short_rest"], 10)).toEqual({
      ok: false,
      message:
        "1 shift is too close to a shift you're already booked on: you need 10 hours off between shifts.",
    });
    expect(
      pickOutcome("Liam O.", ["booked", "short_rest", "short_rest"], 10),
    ).toEqual({
      ok: true,
      message:
        "Booked Liam O. for 1 shift. 2 shifts are too close to a shift they're already booked on: they need 10 hours off between shifts.",
    });
  });

  it("fails when nothing went through", () => {
    expect(takeOutcome("auto", ["full", "full"], 10)).toEqual({
      ok: false,
      message: "2 shifts had already filled up.",
    });
    expect(takeOutcome("pick", ["not_offered"], 10)).toEqual({
      ok: false,
      message:
        "You can't take 1 shift any more. Check your tickets and availability.",
    });
    expect(takeOutcome("pick", [], 10)).toEqual({
      ok: false,
      message: "We couldn't apply for those shifts.",
    });
  });

  it("tells the business what picking someone did", () => {
    expect(
      pickOutcome("Liam O.", ["booked", "booked", "not_eligible"], 10),
    ).toEqual({
      ok: true,
      message:
        "Booked Liam O. for 2 shifts. They can't take 1 shift any more, as their tickets or availability changed.",
    });
    expect(pickOutcome("Liam O.", [], 10)).toEqual({
      ok: false,
      message: "Liam O. has no shifts left to book.",
    });
    expect(pickOutcome("Liam O.", ["not_ready", "not_ready"], 10).message).toBe(
      "2 shifts aren't ready yet. Try again in a minute.",
    );
  });
});
