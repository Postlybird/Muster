import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { leadsWithRestoration, lowestWeekdayPay } from "./industries";

// A stand-in for the database: each table's rows, less the ones the query's
// filters leave out, as PostgREST would answer. A table with no rows here
// can't be read.
type Row = Record<string, unknown>;
const tables = vi.hoisted(
  () =>
    ({ industries: [], rate_cards: [] }) as Record<
      string,
      Record<string, unknown>[] | null
    >,
);

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from }),
}));

function from(name: string) {
  let rows = tables[name] ?? null;
  const value = (row: Row, column: string) =>
    column === "categories.code" ? (row.categories as Row).code : row[column];
  const keep = (test: (row: Row) => boolean) => {
    rows = rows && rows.filter(test);
    return query;
  };
  const query = {
    select: () => query,
    order: () => query,
    eq: (column: string, wanted: unknown) =>
      keep((row) => value(row, column) === wanted),
    is: (column: string, wanted: unknown) =>
      keep((row) => value(row, column) === wanted),
    in: (column: string, wanted: unknown[]) =>
      keep((row) => wanted.includes(value(row, column))),
    then: (done: (answer: unknown) => unknown) =>
      done(
        rows
          ? { data: rows, error: null }
          : { data: null, error: { message: "busy" } },
      ),
  };
  return query;
}

/** A standard card paying 1.25 times its base rate on a weekday. */
const card = (
  code: string,
  base_rate_cents: number,
  effective_from: string,
  more: Row = {},
) => ({
  category_id: code,
  categories: { code },
  base_rate_cents,
  ordinary_multiplier: 1.25,
  level: 1,
  business_id: null,
  archived_at: null,
  effective_from,
  effective_to: null,
  ...more,
});
const workType = (code: string, more: Row = {}) => ({
  id: code,
  code,
  name: code,
  sort_order: 1,
  active: true,
  archived_at: null,
  ...more,
});
const industry = (code: string, ...categories: Row[]) => ({
  code,
  active: true,
  archived_at: null as string | null,
  categories,
});

beforeEach(() => {
  // 24/12/2026 in Sydney, still the 23rd in UTC.
  vi.useFakeTimers({ now: new Date("2026-12-23T21:00:00Z") });
  tables.industries = [
    industry(
      "removals",
      workType("offsider"),
      workType("cleaner"),
      workType("packer", { active: false }),
    ),
  ];
  tables.rate_cards = [
    card("offsider", 2600, "2026-07-01"), // replaced on 1 November
    card("offsider", 2727, "2026-11-01"),
    card("cleaner", 2748, "2026-11-01"),
  ];
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the pay the website advertises (Codex's homepage review)", () => {
  it("is the lowest of the standard cards in effect today", async () => {
    expect(await lowestWeekdayPay()).toBe(3409);
  });

  it.each([
    ["starts tomorrow", card("offsider", 1000, "2026-12-25")],
    [
      "ended yesterday",
      card("offsider", 1000, "2026-12-01", { effective_to: "2026-12-23" }),
    ],
    [
      "was archived",
      card("offsider", 1000, "2026-12-01", { archived_at: "2026-12-02" }),
    ],
    [
      "is one business's own",
      card("offsider", 1000, "2026-12-01", { business_id: "b1" }),
    ],
    [
      "is for another level",
      card("offsider", 1000, "2026-12-01", { level: 2 }),
    ],
    ["is for work that's switched off", card("packer", 1000, "2026-12-01")],
  ])("isn't changed by a card that %s", async (_, other) => {
    tables.rate_cards!.push(other);
    expect(await lowestWeekdayPay()).toBe(3409);
  });

  it("follows a new card from midnight in Sydney", async () => {
    tables.rate_cards!.push(card("offsider", 2800, "2026-12-25"));
    vi.setSystemTime("2026-12-24T12:59:00Z");
    expect(await lowestWeekdayPay()).toBe(3409);
    vi.setSystemTime("2026-12-24T13:00:00Z");
    expect(await lowestWeekdayPay()).toBe(3435); // now the cleaner's
  });

  it("is left out when no card is in effect", async () => {
    tables.rate_cards = [card("offsider", 2727, "2027-07-01")];
    expect(await lowestWeekdayPay()).toBeNull();
  });
});

describe("leading the website with restoration (Codex, finding 80)", () => {
  beforeEach(() => {
    tables.industries!.push(industry("restoration", workType("technician")));
    tables.rate_cards!.push(card("technician", 2837, "2026-11-01"));
  });

  it("does while people can book it", async () => {
    expect(await leadsWithRestoration()).toBe(true);
  });

  it.each([
    ["the industry", () => (tables.industries!.at(-1)!.active = false)],
    [
      "its work types",
      () =>
        (tables.industries!.at(-1)!.categories = [
          workType("technician", { archived_at: "2026-12-01" }),
        ]),
    ],
    ["its rate card", () => tables.rate_cards!.pop()],
  ])("doesn't once our team has taken off %s", async (_, switchOff) => {
    switchOff();
    expect(await leadsWithRestoration()).toBe(false);
  });

  it.each(["industries", "rate_cards"])(
    "still does when the %s can't be read just now",
    async (table) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      tables[table] = null;
      expect(await leadsWithRestoration()).toBe(true);
    },
  );
});
