import { describe, expect, it } from "vitest";

import { overtimeLine } from "./overtime-format";

describe("the overtime note's words", () => {
  const facts = {
    reason: "day" as const,
    priorMinutes: 360,
    extraPayCents: 3847,
    extraBillCents: 5200,
  };

  it("say how much of the shift is overtime, and what it adds", () => {
    expect(
      overtimeLine({ ...facts, minutes: 144 }, "business", "would be"),
    ).toBe(
      "With their other shifts with us that day (6 h), 2.4 h of this shift would be overtime: about $52.00 more, excluding GST.",
    );
  });

  it("say when the shift is only at a higher rate (Codex re-check)", () => {
    expect(
      overtimeLine({ ...facts, minutes: 0, priorMinutes: 120 }, "worker", "is"),
    ).toBe(
      "With your other shifts with us that day (2 h), this shift is paid at a higher rate: about $38.47 more for you.",
    );
  });
});
