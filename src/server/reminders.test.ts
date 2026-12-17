import { beforeEach, describe, expect, it, vi } from "vitest";

import { TEMPLATES } from "@/config/notifications";

import { sendReminders } from "./reminders";

// A stand-in for the database: each query answers with what the test set
// for "assignments.select.<kind>" when finding bookings due a reminder, or
// "assignments.update.<kind>" when marking one reminded. Every update is
// kept, with its filters, in `updates`.
type Answer = { data?: unknown; error?: unknown };
type Update = { values: Record<string, unknown>; filters: unknown[][] };
const { answers, notify, updates } = vi.hoisted(() => ({
  answers: new Map<string, Answer>(),
  notify: vi.fn(),
  updates: [] as Update[],
}));

function table(name: string) {
  let query = "";
  const filters: unknown[][] = [];
  const chain = {
    select: () => {
      query ||= `${name}.select`;
      return chain;
    },
    update: (values: Record<string, unknown>) => {
      const kind = "reminded_soon_at" in values ? "soon" : "day_before";
      query = `${name}.update.${kind}`;
      updates.push({ values, filters });
      return chain;
    },
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return chain;
    },
    is: (column: string, value: unknown) => {
      if (query === `${name}.select`) {
        query += column === "reminded_soon_at" ? ".soon" : ".day_before";
      }
      filters.push([column, value]);
      return chain;
    },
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
  due("soon", startsAt);
}

/** A booking at a Sydney site, found for a reminder. */
function due(kind: "soon" | "day_before", startsAt: string) {
  answers.set(`assignments.select.${kind}`, {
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
  updates.length = 0;
  notify.mockReset();
  notify.mockResolvedValue(true);
});

const sent = {
  url: "/worker/shifts/j1",
  shiftIds: ["s1"],
  dedupeKey: "reminder_soon:a1",
};

describe("the two-hour reminder", () => {
  it("says today for a shift later today", async () => {
    dueSoon("2026-12-16T02:00:00Z"); // 1:00 pm in Sydney
    await sendReminders(new Date("2026-12-16T00:00:00Z")); // 11:00 am
    expect(notify).toHaveBeenCalledWith(
      "reminder_soon",
      "p1",
      expect.objectContaining({ when: "today from 1:00 pm" }),
      sent,
    );
  });

  it("names the day of a shift just after midnight", async () => {
    dueSoon("2026-12-16T14:30:00Z"); // 1:30 am on Thursday in Sydney
    await sendReminders(new Date("2026-12-16T12:30:00Z")); // 11:30 pm Wednesday
    expect(notify).toHaveBeenCalledWith(
      "reminder_soon",
      "p1",
      expect.objectContaining({ when: "on Thu 17 Dec from 1:30 am" }),
      sent,
    );
  });
});

describe("a reminder is saved before its booking is marked (Codex review)", () => {
  const now = new Date("2026-12-16T00:00:00Z");

  it("marks the booking reminded only once its reminder is saved", async () => {
    dueSoon("2026-12-16T02:00:00Z");
    notify.mockImplementation(async () => {
      expect(updates).toEqual([]);
      return true;
    });
    expect(await sendReminders(now)).toEqual({ dayBefore: 0, soon: 1 });
    expect(updates).toEqual([
      {
        values: { reminded_soon_at: now.toISOString() },
        filters: [
          ["id", "a1"],
          ["reminded_soon_at", null],
        ],
      },
    ]);
  });

  it("leaves one that couldn't be saved unmarked, for the next run", async () => {
    dueSoon("2026-12-16T02:00:00Z");
    notify.mockResolvedValue(false);
    expect(await sendReminders(now)).toEqual({ dayBefore: 0, soon: 0 });
    expect(updates).toEqual([]);
  });
});

describe("the day-before reminder (Audit 05)", () => {
  const now = new Date("2026-12-16T00:00:00Z"); // 11:00 am Wednesday in Sydney

  it("names the shift's day, under a heading that doesn't, as it may wait for morning", async () => {
    due("day_before", "2026-12-16T22:00:00Z"); // 9:00 am Thursday
    expect(await sendReminders(now)).toEqual({ dayBefore: 1, soon: 0 });
    expect(notify).toHaveBeenCalledWith(
      "reminder_day_before",
      "p1",
      expect.objectContaining({ when: "on Thu 17 Dec from 9:00 am" }),
      { ...sent, dedupeKey: "reminder_day_before:a1" },
    );
    expect(TEMPLATES.reminder_day_before.title).toBe("Upcoming shift");
  });

  it("isn't sent for a shift booked for later the same day", async () => {
    due("day_before", "2026-12-16T08:00:00Z"); // 7:00 pm Wednesday
    expect(await sendReminders(now)).toEqual({ dayBefore: 0, soon: 0 });
    expect(notify).not.toHaveBeenCalled();
    expect(updates.map((update) => update.values)).not.toContainEqual({
      reminded_day_before_at: now.toISOString(),
    });
  });
});
