import { fromZonedTime } from "date-fns-tz";
import { describe, expect, it } from "vitest";

import type { CostRules, HoursRules } from "./pay";
import {
  costCancellation,
  invoicesFor,
  invoiceUnfinished,
  isOverdue,
  isRunDay,
  lastFullWeek,
  MAX_INVOICE_REMINDERS,
  owedOn,
  paydayOf,
  reminderDue,
  weekEndsAt,
  weekOf,
  runDayReached,
} from "./pay-runs";

const SYDNEY = "Australia/Sydney";

function sydney(local: string): Date {
  return fromZonedTime(`${local}:00`, SYDNEY);
}

const hoursRules: HoursRules = {
  timeZone: SYDNEY,
  publicHolidays: new Set(),
  overtimeAfterMinutes: 456,
  night: { start: "19:00", end: "06:00" },
};

// $37.50 an hour ordinary and $45 on Saturdays; billed at pay plus 20%
// on-costs plus a 20% margin ($54 and $64.80).
const costRules: CostRules = {
  card: {
    baseRateCents: 3000,
    multipliers: {
      ordinary: 1.25,
      saturday: 1.5,
      sunday: 1.75,
      public_holiday: 2.5,
      overtime: 1.75,
      night: 1.5,
    },
  },
  billRule: { method: "markup", marginPct: 20 },
  onCostPct: 20,
  minEngagementMinutes: 180,
  urgent: null,
  gstPct: 10,
};

describe("the week a run covers", () => {
  it("runs Monday to Sunday", () => {
    for (const day of ["2026-10-26", "2026-10-28", "2026-11-01"]) {
      expect(weekOf(day)).toEqual({ start: "2026-10-26", end: "2026-11-01" });
    }
  });

  it("is the last full week before the run", () => {
    for (const day of ["2026-10-26", "2026-10-28", "2026-11-01"]) {
      expect(lastFullWeek(day)).toEqual({
        start: "2026-10-19",
        end: "2026-10-25",
      });
    }
  });

  it("runs on the day set", () => {
    expect(isRunDay("2026-10-26", "monday")).toBe(true);
    expect(isRunDay("2026-10-28", "monday")).toBe(false);
    expect(isRunDay("2026-10-28", "wednesday")).toBe(true);
  });

  it("ends at midnight on Sunday, local time", () => {
    expect(
      weekEndsAt({ start: "2026-10-19", end: "2026-10-25" }, SYDNEY),
    ).toEqual(new Date("2026-10-25T13:00:00Z"));
  });
});

describe("late business cancellations", () => {
  it("charge the recorded hours at the shift's rate, and pay nothing unless set", () => {
    const cost = costCancellation(
      {
        shift: {
          start: sydney("2026-11-07T07:00"),
          end: sydney("2026-11-07T15:00"),
          breakMinutes: 30,
        },
        chargeHours: 3,
        payHours: null,
        arrived: false,
      },
      hoursRules,
      costRules,
    );
    expect(cost.type).toBe("saturday");
    expect(cost.billMinutes).toBe(180);
    expect(cost.bill.billCents).toBe(19_440);
    expect(cost.payMinutes).toBe(0);
    expect(cost.pay.payCents).toBe(0);
  });

  it("pay a worker who had arrived the minimum engagement, and charge it", () => {
    const cost = costCancellation(
      {
        shift: {
          start: sydney("2026-11-04T07:00"),
          end: sydney("2026-11-04T11:00"),
          breakMinutes: 0,
        },
        chargeHours: 2,
        payHours: null,
        arrived: true,
      },
      hoursRules,
      costRules,
    );
    expect(cost.type).toBe("ordinary");
    expect([cost.billMinutes, cost.payMinutes]).toEqual([180, 180]);
    expect(cost.bill.billCents).toBe(16_200);
    expect(cost.pay.payCents).toBe(11_250);
  });

  it("carry an urgent call-out's loadings", () => {
    const cost = costCancellation(
      {
        shift: {
          start: sydney("2026-11-04T07:00"),
          end: sydney("2026-11-04T11:00"),
          breakMinutes: 0,
        },
        chargeHours: 3,
        payHours: 3,
        arrived: false,
      },
      hoursRules,
      { ...costRules, urgent: { payPct: 10, billPct: 20 } },
    );
    expect(cost.bill.billCents).toBe(19_440);
    expect(cost.pay.payCents).toBe(12_375);
    expect(cost.pay.urgentPayCents).toBe(1_125);
  });
});

describe("invoices", () => {
  it("are one per business, with GST on the subtotal and due on its terms", () => {
    expect(
      invoicesFor(
        [
          { business_id: "b1", bill_cents: 22_000 },
          { business_id: "b2", bill_cents: 10_001 },
          { business_id: "b1", bill_cents: 13_500 },
        ],
        {
          issuedOn: "2026-10-28",
          gstPct: 10,
          termsDays: (id) => (id === "b1" ? 14 : 7),
        },
      ),
    ).toEqual([
      {
        business_id: "b1",
        issued_on: "2026-10-28",
        due_on: "2026-11-11",
        subtotal_cents: 35_500,
        gst_cents: 3_550,
        total_cents: 39_050,
      },
      {
        business_id: "b2",
        issued_on: "2026-10-28",
        due_on: "2026-11-04",
        subtotal_cents: 10_001,
        gst_cents: 1_000,
        total_cents: 11_001,
      },
    ]);
  });

  it("are overdue once unpaid after the due date", () => {
    const today = "2026-10-28";
    expect(isOverdue({ status: "issued", due_on: "2026-10-27" }, today)).toBe(
      true,
    );
    expect(isOverdue({ status: "issued", due_on: today }, today)).toBe(false);
    expect(isOverdue({ status: "paid", due_on: "2026-10-01" }, today)).toBe(
      false,
    );
  });
});

describe("invoices still to finish", () => {
  const made = { status: "issued", pdf_path: "b1/INV-1.pdf", emailed_at: null };

  it("are those without a PDF, or unpaid and not emailed (Audit 05)", () => {
    expect(invoiceUnfinished({ ...made, pdf_path: null })).toBe(true);
    expect(invoiceUnfinished(made)).toBe(true);
    expect(invoiceUnfinished({ ...made, emailed_at: "2026-12-16" })).toBe(
      false,
    );
  });

  it("aren't emailed once paid or credited, as the email asks for payment", () => {
    expect(invoiceUnfinished({ ...made, status: "paid" })).toBe(false);
    expect(invoiceUnfinished({ ...made, status: "credited" })).toBe(false);
    expect(invoiceUnfinished({ ...made, status: "paid", pdf_path: null })).toBe(
      true,
    );
  });
});

describe("what an invoice's emails ask for", () => {
  // $429.39 with $39.04 GST.
  const invoice = {
    status: "issued",
    total_cents: 42_939,
    gst_cents: 3_904,
    credited_cents: 0,
    credit_notes: [] as { gst_cents: number }[],
  };

  it("is the invoice's total and GST until it's credited", () => {
    expect(owedOn(invoice)).toEqual({ totalCents: 42_939, gstCents: 3_904 });
  });

  it("is what's left after its credit notes, with the GST left (Codex re-check)", () => {
    const credited = {
      ...invoice,
      credited_cents: 11_000 + 2_200,
      credit_notes: [{ gst_cents: 1_000 }, { gst_cents: 200 }],
    };
    expect(owedOn(credited)).toEqual({ totalCents: 29_739, gstCents: 2_704 });
  });

  it("is nothing once it's paid or credited in full", () => {
    expect(owedOn({ ...invoice, status: "paid" })).toBeNull();
    expect(owedOn({ ...invoice, status: "credited" })).toBeNull();
  });
});

describe("overdue reminders", () => {
  const invoice = {
    status: "issued",
    due_on: "2026-11-10",
    reminders_sent: 0,
    last_reminder_on: null as string | null,
  };

  it("start the day after the invoice falls due", () => {
    expect(reminderDue(invoice, "2026-11-10", 7)).toBe(false);
    expect(reminderDue(invoice, "2026-11-11", 7)).toBe(true);
  });

  it("come again every few days while it's unpaid", () => {
    const reminded = {
      ...invoice,
      reminders_sent: 1,
      last_reminder_on: "2026-11-11",
    };
    expect(reminderDue(reminded, "2026-11-11", 7)).toBe(false);
    expect(reminderDue(reminded, "2026-11-17", 7)).toBe(false);
    expect(reminderDue(reminded, "2026-11-18", 7)).toBe(true);
  });

  it("stop once it's paid, after the last one, or when turned off", () => {
    expect(reminderDue({ ...invoice, status: "paid" }, "2026-11-20", 7)).toBe(
      false,
    );
    expect(
      reminderDue(
        {
          ...invoice,
          reminders_sent: MAX_INVOICE_REMINDERS,
          last_reminder_on: "2026-11-01",
        },
        "2026-12-30",
        7,
      ),
    ).toBe(false);
    expect(reminderDue(invoice, "2026-11-20", 0)).toBe(false);
  });
});

describe("runDayReached", () => {
  it("is true from the run day to Sunday of the same week", () => {
    // 10/11/2026 is a Tuesday.
    expect(runDayReached("2026-11-10", "wednesday")).toBe(false);
    expect(runDayReached("2026-11-11", "wednesday")).toBe(true);
    expect(runDayReached("2026-11-15", "wednesday")).toBe(true);
    expect(runDayReached("2026-11-16", "wednesday")).toBe(false);
    expect(runDayReached("2026-11-16", "monday")).toBe(true);
  });
});

describe("paydayOf", () => {
  it("is the week's run day, the week after it", () => {
    // The week of Monday 7/12/2026 to Sunday 13/12/2026.
    const week = { start: "2026-12-07", end: "2026-12-13" };
    expect(paydayOf(week, "wednesday")).toBe("2026-12-16");
    expect(paydayOf(week, "monday")).toBe("2026-12-14");
    expect(paydayOf(week, "sunday")).toBe("2026-12-20");
  });
});
