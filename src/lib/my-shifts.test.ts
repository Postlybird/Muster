import { describe, expect, it } from "vitest";

import {
  attendanceOf,
  cancellable,
  groupMyShifts,
  liveShift,
  type MyShift,
} from "./my-shifts";

function shift(overrides: Partial<MyShift>): MyShift {
  return {
    shift_id: "s1",
    job_id: "j1",
    starts_at: "2026-11-02T20:00:00Z",
    ends_at: "2026-11-03T04:30:00Z",
    break_minutes: 30,
    job_type: "multi_day",
    category_name: "Restoration labourer",
    business_name: "Harbour Restoration",
    suburb: "Granville",
    state: "NSW",
    application_status: "applied",
    assignment_id: null,
    assignment_status: null,
    hourly_cents: 3313,
    estimate_cents: 26504,
    callout_loading: false,
    ...overrides,
  };
}

describe("my shifts", () => {
  const now = new Date("2026-10-30T00:00:00Z");

  it("sorts shifts still to come into booked, applied and filled", () => {
    const groups = groupMyShifts(
      [
        shift({
          shift_id: "b2",
          starts_at: "2026-11-03T20:00:00Z",
          ends_at: "2026-11-04T04:30:00Z",
          application_status: "booked",
          assignment_id: "x2",
          assignment_status: "confirmed",
        }),
        shift({
          shift_id: "b1",
          application_status: "booked",
          assignment_id: "x1",
          assignment_status: "confirmed",
        }),
        shift({ shift_id: "a1", job_id: "j2" }),
        shift({ shift_id: "d1", job_id: "j3", application_status: "declined" }),
        shift({
          shift_id: "c1",
          job_id: "j5",
          application_status: "booked",
          assignment_id: "x5",
          assignment_status: "cancelled_by_business",
        }),
        shift({
          shift_id: "r1",
          job_id: "j6",
          application_status: "booked",
          assignment_id: "x6",
          assignment_status: "cancelled_by_admin",
        }),
        // Already over.
        shift({
          shift_id: "old",
          job_id: "j4",
          starts_at: "2026-10-01T20:00:00Z",
          ends_at: "2026-10-02T04:30:00Z",
          application_status: "booked",
          assignment_status: "confirmed",
        }),
      ],
      now,
    );
    expect(groups.booked).toHaveLength(1);
    expect(groups.booked[0]?.shifts.map((s) => s.shift_id)).toEqual([
      "b1",
      "b2",
    ]);
    expect(groups.applied.map((j) => j.jobId)).toEqual(["j2"]);
    expect(groups.filled.map((j) => j.jobId)).toEqual(["j3"]);
    expect(groups.cancelled.map((j) => j.jobId)).toEqual(["j5"]);
    expect(groups.removed.map((j) => j.jobId)).toEqual(["j6"]);
  });
});

describe("cancelling", () => {
  it("covers booked shifts still to start, flagging late ones", () => {
    const now = new Date("2026-11-02T10:00:00Z");
    const booked = {
      application_status: "booked" as const,
      assignment_status: "confirmed" as const,
    };
    const rows = [
      shift({
        ...booked,
        shift_id: "soon",
        assignment_id: "x1",
        starts_at: "2026-11-02T16:00:00Z",
      }),
      shift({
        ...booked,
        shift_id: "later",
        assignment_id: "x2",
        starts_at: "2026-11-04T16:00:00Z",
      }),
      shift({
        ...booked,
        shift_id: "started",
        assignment_id: "x3",
        starts_at: "2026-11-02T09:00:00Z",
      }),
      shift({ shift_id: "applied" }),
    ];
    expect(
      cancellable(rows, 12, now).map((b) => [b.assignmentId, b.late]),
    ).toEqual([
      ["x1", true],
      ["x2", false],
    ]);
  });
});

describe("on the day", () => {
  const booked = {
    application_status: "booked" as const,
    assignment_status: "confirmed" as const,
    assignment_id: "x1",
  };

  it("finds the shift on now, from two hours before to twelve after", () => {
    const rows = [
      shift({
        ...booked,
        starts_at: "2026-11-02T20:00:00Z",
        ends_at: "2026-11-03T04:30:00Z",
      }),
    ];
    const at = (iso: string) => liveShift(rows, new Date(iso))?.shift_id;
    expect(at("2026-11-02T17:59:00Z")).toBeUndefined();
    expect(at("2026-11-02T18:00:00Z")).toBe("s1");
    expect(at("2026-11-03T16:30:00Z")).toBe("s1");
    expect(at("2026-11-03T16:31:00Z")).toBeUndefined();
  });

  it("knows whether to clock in or out next", () => {
    expect(attendanceOf([]).next).toBe("clock_in");
    const inEvent = { kind: "clock_in", occurred_at: "2026-11-02T20:02:00Z" };
    expect(attendanceOf([inEvent])).toEqual({
      startedAt: inEvent.occurred_at,
      confirmedByBusiness: false,
      clockedOutAt: null,
      next: "clock_out",
    });
    // The business confirmed they arrived when their phone couldn't.
    expect(
      attendanceOf([
        { kind: "arrival_confirmed", occurred_at: "2026-11-02T20:05:00Z" },
      ]),
    ).toMatchObject({ confirmedByBusiness: true, next: "clock_out" });
    expect(
      attendanceOf([
        inEvent,
        { kind: "clock_out", occurred_at: "2026-11-03T04:31:00Z" },
      ]).next,
    ).toBeNull();
  });
});
