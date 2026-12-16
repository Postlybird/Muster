import { beforeEach, describe, expect, it, vi } from "vitest";

import { sendReminders } from "./reminders";

// A stand-in for the database: each query answers with what the test set
// for "assignments.select", or "assignments.update.<kind>" when claiming.
type Answer = { data?: unknown; error?: unknown };
const { answers, notify } = vi.hoisted(() => ({
  answers: new Map<string, Answer>(),
  notify: vi.fn(),
}));

function table(name: string) {
  let query = "";
  const chain = {
    select: () => {
      query ||= `${name}.select`;
      return chain;
    },
    update: (values: Record<string, unknown>) => {
      query = `${name}.update.${"reminded_soon_at" in values ? "soon" : "day_before"}`;
      return chain;
    },
    eq: () => chain,
    is: () => chain,
    gt: () => chain,
    lte: () => chain,
    in: () => chain,
    then: (done: (value: Answer) => unknown) =>
      done({ data: null, error: null, ...answers.get(query) }),
  };
  return chain;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: table }),
}));
vi.mock("./notifications", () => ({ notify }));

/** A booking at a Sydney site, due its two-hour reminder. */
function dueSoon(startsAt: string) {
  answers.set("assignments.select", { data: [{ id: "a1" }] });
  answers.set("assignments.update.soon", {
    data: [
      {
        id: "a1",
        shift_id: "s1",
        workers: { profile_id: "p1" },
        shifts: {
          starts_at: startsAt,
          job_id: "j1",
          jobs: {
            report_to_name: null,
            report_to_phone: null,
            categories: { name: "Commercial cleaner" },
            businesses: { trading_name: "Westside Cleaning", legal_name: "" },
            sites: {
              address_line1: "12 Main St",
              suburb: "Blacktown",
              state: "NSW",
              report_to_name: null,
              report_to_phone: null,
            },
          },
        },
      },
    ],
  });
}

beforeEach(() => {
  answers.clear();
  notify.mockReset();
});

describe("the two-hour reminder", () => {
  it("says today for a shift later today", async () => {
    dueSoon("2026-12-16T02:00:00Z"); // 1:00 pm in Sydney
    await sendReminders(new Date("2026-12-16T00:00:00Z")); // 11:00 am
    expect(notify).toHaveBeenCalledWith(
      "reminder_soon",
      "p1",
      expect.objectContaining({ when: "today from 1:00 pm" }),
      { url: "/worker/shifts/j1", shiftIds: ["s1"] },
    );
  });

  it("names the day of a shift just after midnight", async () => {
    dueSoon("2026-12-16T14:30:00Z"); // 1:30 am on Thursday in Sydney
    await sendReminders(new Date("2026-12-16T12:30:00Z")); // 11:30 pm Wednesday
    expect(notify).toHaveBeenCalledWith(
      "reminder_soon",
      "p1",
      expect.objectContaining({ when: "on Thu 17 Dec from 1:30 am" }),
      { url: "/worker/shifts/j1", shiftIds: ["s1"] },
    );
  });
});
