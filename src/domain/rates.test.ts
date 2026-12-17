import { describe, expect, it } from "vitest";

import {
  awardRulesSummary,
  hourlyPayCents,
  hourlyPayTable,
  pickBillRule,
  pickRateCard,
  allowancesFrom,
  allowancesToRow,
  rateCardFromRow,
  shortRestPayCents,
  type RateCard,
} from "./rates";

const card: RateCard = {
  baseRateCents: 2650,
  multipliers: {
    ordinary: 1.25,
    saturday: 1.75,
    sunday: 2.25,
    public_holiday: 2.75,
    overtime: 1.875,
    night: 1.4,
  },
};

describe("hourly pay", () => {
  it("multiplies the base rate (casual loading is in the multiplier)", () => {
    expect(hourlyPayCents(card, "saturday")).toBe(4638); // 26.50 × 1.75 = 46.375
    expect(hourlyPayCents(card, "sunday")).toBe(5963); // 59.625
    expect(hourlyPayCents(card, "public_holiday")).toBe(7288); // 72.875
  });

  it("rounds half a cent up", () => {
    expect(hourlyPayCents(card, "ordinary")).toBe(3313); // 33.125
    expect(hourlyPayCents(card, "overtime")).toBe(4969); // 49.6875
  });

  it("avoids floating-point drift", () => {
    // 1.15 can't be represented exactly in binary; 1000 × 1.15 must still be 1150.
    const tricky: RateCard = {
      ...card,
      baseRateCents: 1000,
      multipliers: { ...card.multipliers, night: 1.15 },
    };
    expect(hourlyPayCents(tricky, "night")).toBe(1150);
  });

  it("builds a table for every rate type, falling back where a card has no award rates", () => {
    expect(hourlyPayTable(card)).toEqual({
      ordinary: 3313,
      saturday: 4638,
      sunday: 5963,
      public_holiday: 7288,
      overtime: 4969,
      night: 3710,
      saturday_after: 4638,
      overtime_after: 4969,
      early_late: 3313,
      night_shift: 3313,
    });
  });

  it("reads numeric strings from the database", () => {
    const fromRow = rateCardFromRow({
      base_rate_cents: 2650,
      ordinary_multiplier: "1.250",
      saturday_multiplier: "1.750",
      sunday_multiplier: "2.250",
      public_holiday_multiplier: "2.750",
      overtime_multiplier: "1.875",
      night_multiplier: "1.400",
    });
    expect(fromRow).toEqual({
      ...card,
      award: {
        overtimeAfterMinutes: null,
        tierMinutes: 120,
        saturdayLaterFrom: null,
        ordinaryHours: null,
        earlyLate: null,
        nightShiftFinishesBy: null,
      },
      superFreeTypes: ["overtime", "overtime_after"],
      allowances: [],
    });
  });

  it("reads an award's rules from the card", () => {
    const fromRow = rateCardFromRow({
      base_rate_cents: 2748,
      ordinary_multiplier: "1.250",
      saturday_multiplier: "1.750",
      sunday_multiplier: "2.250",
      public_holiday_multiplier: "2.750",
      overtime_multiplier: "1.750",
      night_multiplier: "1.250",
      saturday_after_multiplier: null,
      overtime_after_multiplier: "2.250",
      early_late_multiplier: "1.400",
      night_shift_multiplier: "1.550",
      tier_hours: "2.00",
      overtime_after_hours: "7.60",
      saturday_later_from: null,
      ordinary_from: null,
      ordinary_to: null,
      early_late_starts_before: "06:00:00",
      early_late_finishes_after: "18:00:00",
      night_shift_finishes_by: "08:00:00",
    });
    expect(fromRow.multipliers).toEqual({
      ordinary: 1.25,
      saturday: 1.75,
      sunday: 2.25,
      public_holiday: 2.75,
      overtime: 1.75,
      night: 1.25,
      overtime_after: 2.25,
      early_late: 1.4,
      night_shift: 1.55,
    });
    expect(fromRow.award).toEqual({
      overtimeAfterMinutes: 456,
      tierMinutes: 120,
      saturdayLaterFrom: null,
      ordinaryHours: null,
      earlyLate: { startsBefore: "06:00", finishesAfter: "18:00" },
      nightShiftFinishesBy: "08:00",
    });
  });

  it("reads the rate after a short rest, where the award pays one", () => {
    const row = {
      base_rate_cents: 2748,
      ordinary_multiplier: 1.25,
      saturday_multiplier: 1.75,
      sunday_multiplier: 2.25,
      public_holiday_multiplier: 2.75,
      overtime_multiplier: 1.75,
      night_multiplier: 1.25,
    };
    const cleaner = rateCardFromRow({ ...row, short_rest_multiplier: "2.250" });
    expect(shortRestPayCents(cleaner)).toBe(6183);
    expect(
      awardRulesSummary(cleaner, (cents) => `$${(cents / 100).toFixed(2)}`),
    ).toContain(
      "Shift started without the rest between shifts: $61.83 an hour, the whole shift",
    );
    const none = rateCardFromRow({ ...row, short_rest_multiplier: null });
    expect(shortRestPayCents(none)).toBeNull();
    expect(JSON.stringify(none)).not.toContain("shortRest");
  });

  it("ignores a shift loading's times without its rate", () => {
    const fromRow = rateCardFromRow({
      base_rate_cents: 2748,
      ordinary_multiplier: 1.25,
      saturday_multiplier: 1.75,
      sunday_multiplier: 2.25,
      public_holiday_multiplier: 2.75,
      overtime_multiplier: 1.75,
      night_multiplier: 1.25,
      early_late_starts_before: "06:00:00",
      night_shift_finishes_by: "08:00:00",
    });
    expect(fromRow.award?.earlyLate).toBeNull();
    expect(fromRow.award?.nightShiftFinishesBy).toBeNull();
  });
});

describe("rate types priced without super", () => {
  const row = {
    base_rate_cents: 2748,
    ordinary_multiplier: 1.25,
    saturday_multiplier: 1.75,
    sunday_multiplier: 2.25,
    public_holiday_multiplier: 2.75,
    overtime_multiplier: 1.75,
    night_multiplier: 1.25,
  };

  it("are overtime unless the card says otherwise", () => {
    expect(rateCardFromRow(row).superFreeTypes).toEqual([
      "overtime",
      "overtime_after",
    ]);
    expect(
      rateCardFromRow({ ...row, super_free_types: ["sunday", "overtime"] })
        .superFreeTypes,
    ).toEqual(["overtime", "sunday"]);
    expect(
      rateCardFromRow({ ...row, super_free_types: [] }).superFreeTypes,
    ).toEqual([]);
  });

  it("never include ordinary hours or shift loadings", () => {
    expect(
      rateCardFromRow({
        ...row,
        super_free_types: ["ordinary", "night_shift", "saturday"],
      }).superFreeTypes,
    ).toEqual(["saturday"]);
  });
});

describe("allowances on a rate card", () => {
  it("are read from the card, keeping only complete ones", () => {
    expect(
      allowancesFrom([
        {
          name: "Fares and travel allowance",
          pay_cents: 2241,
          when: "each_shift",
        },
        {
          name: "Meal allowance",
          pay_cents: 1753,
          when: "overtime",
          after_hours: 2,
        },
        {
          name: "Furniture carter allowance",
          pay_cents: 73,
          when: "each_hour",
          after_hours: 1,
        },
        { name: "", pay_cents: 100, when: "each_shift" },
        { name: "No amount", when: "each_shift" },
        { name: "Daily", pay_cents: 100, when: "each_day", after_hours: 3 },
        { name: "Unknown", pay_cents: 100, when: "weekly" },
        // No longer paid this way (owner, 16/12/2026).
        { name: "Late", pay_cents: 100, when: "late_overtime", after_hours: 2 },
        "not an allowance",
      ]),
    ).toEqual([
      {
        name: "Fares and travel allowance",
        payCents: 2241,
        when: "each_shift",
        afterMinutes: 0,
      },
      {
        name: "Meal allowance",
        payCents: 1753,
        when: "overtime",
        afterMinutes: 120,
      },
      // Hours after only matter for overtime.
      {
        name: "Furniture carter allowance",
        payCents: 73,
        when: "each_hour",
        afterMinutes: 0,
      },
      // Once a day (owner, 14/11/2026).
      { name: "Daily", payCents: 100, when: "each_day", afterMinutes: 0 },
    ]);
    expect(allowancesFrom(null)).toEqual([]);
  });

  it("are saved the way they're read", () => {
    const allowances = allowancesFrom([
      {
        name: "Meal allowance",
        pay_cents: 1753,
        when: "overtime",
        after_hours: 2.5,
      },
      { name: "Furniture carter allowance", pay_cents: 73, when: "each_hour" },
    ]);
    expect(allowancesFrom(allowancesToRow(allowances))).toEqual(allowances);
    expect(allowancesToRow(allowances)).toEqual([
      {
        name: "Meal allowance",
        pay_cents: 1753,
        when: "overtime",
        after_hours: 2.5,
      },
      {
        name: "Furniture carter allowance",
        pay_cents: 73,
        when: "each_hour",
        after_hours: null,
      },
    ]);
  });
});

describe("choosing the rate card for a shift", () => {
  const card = (
    id: string,
    business_id: string | null,
    level: number,
    effective_from: string,
    effective_to: string | null = null,
  ) => ({
    id,
    business_id,
    category_id: "cleaner",
    level,
    effective_from,
    effective_to,
  });
  const cards = [
    card("standard-jan", null, 1, "2026-01-01"),
    card("standard-jul", null, 1, "2026-07-01"),
    card("host-b", "b", 1, "2026-09-01", "2026-12-31"),
    card("standard-level-2", null, 2, "2026-01-01"),
  ];
  const pick = (businessId: string, date: string, level = 1) =>
    pickRateCard(cards, { businessId, categoryId: "cleaner", level, date })
      ?.id ?? null;

  it("uses the latest standard card in effect", () => {
    expect(pick("a", "2026-03-01")).toBe("standard-jan");
    expect(pick("a", "2026-08-01")).toBe("standard-jul");
  });

  it("uses the business's own card while it's in effect", () => {
    expect(pick("b", "2026-10-01")).toBe("host-b");
    expect(pick("b", "2027-01-05")).toBe("standard-jul");
  });

  it("finds nothing for a level or date without a card", () => {
    expect(pick("a", "2026-08-01", 3)).toBeNull();
    expect(pick("a", "2025-12-31")).toBeNull();
    expect(pick("a", "2026-08-01", 2)).toBe("standard-level-2");
  });
});

describe("choosing the bill rule for a shift", () => {
  const rule = (
    id: string,
    business_id: string | null,
    category_id: string | null,
    effective_from: string,
    effective_to: string | null = null,
  ) => ({ id, business_id, category_id, effective_from, effective_to });
  const rules = [
    rule("category", null, "cleaner", "2026-01-01"),
    rule("business-all", "b", null, "2026-01-01"),
    rule("business-cleaner", "b", "cleaner", "2026-06-01"),
    rule("business-cleaner-spring", "b", "cleaner", "2026-09-01", "2026-10-31"),
  ];
  const pick = (businessId: string, categoryId: string, date: string) =>
    pickBillRule(rules, { businessId, categoryId, date })?.id ?? null;

  it("prefers the most specific rule in effect", () => {
    expect(pick("a", "cleaner", "2026-05-01")).toBe("category");
    expect(pick("b", "cleaner", "2026-05-01")).toBe("business-all");
    expect(pick("b", "cleaner", "2026-07-01")).toBe("business-cleaner");
    expect(pick("b", "labourer", "2026-07-01")).toBe("business-all");
  });

  it("takes the latest start date, and drops rules that have ended", () => {
    expect(pick("b", "cleaner", "2026-10-15")).toBe("business-cleaner-spring");
    expect(pick("b", "cleaner", "2026-11-15")).toBe("business-cleaner");
  });

  it("falls back to the default margin when nothing applies", () => {
    expect(pick("a", "labourer", "2026-07-01")).toBeNull();
  });
});
