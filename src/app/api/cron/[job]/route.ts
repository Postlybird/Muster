import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { checkAttendance } from "@/server/attendance";
import { checkCallouts } from "@/server/callouts";
import { runCompliance } from "@/server/compliance";
import { finishCreditNotes } from "@/server/credit-notes";
import { sendDueNotifications } from "@/server/notifications";
import {
  finishInvoices,
  scheduledPayRun,
  sendInvoiceReminders,
} from "@/server/pay-runs";
import { finishShifts } from "@/server/reliability";
import { sendReminders } from "@/server/reminders";
import { runTimesheets } from "@/server/timesheets";

/**
 * Scheduled jobs, called with the CRON_SECRET by Supabase's scheduler
 * (pg_cron; the schedule is in the scheduled_jobs migration).
 */
const JOBS: Record<string, () => Promise<unknown>> = {
  reminders: () => sendReminders(),
  "finish-shifts": () => finishShifts(),
  attendance: () => checkAttendance(),
  timesheets: () => runTimesheets(),
  "pay-run": () => scheduledPayRun(),
  // Each morning: any invoice not yet made or emailed (Audit 05), overdue
  // reminders, and any credit note not yet sent.
  "invoice-reminders": async () => ({
    invoices: await finishInvoices(),
    reminders: await sendInvoiceReminders(),
    creditNotes: await finishCreditNotes(),
  }),
  notifications: () => sendDueNotifications(),
  compliance: () => runCompliance(),
  callouts: () => checkCallouts(),
};

function allowed(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  const given = request.headers.get("authorization") ?? "";
  if (!secret) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(given);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

async function run(
  request: Request,
  { params }: RouteContext<"/api/cron/[job]">,
) {
  if (!allowed(request)) {
    return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  }
  const { job } = await params;
  const task = JOBS[job];
  if (!task) {
    return NextResponse.json({ error: "No such job" }, { status: 404 });
  }
  return NextResponse.json({ job, result: await task() });
}

export const GET = run;
export const POST = run;
