import "server-only";

import type { SettingsValues } from "@/config/settings";
import {
  isRunDay,
  lastFullWeek,
  MAX_INVOICE_REMINDERS,
  owedOn,
  paydayOf,
  reminderDue,
  UNFINISHED_INVOICES,
  weekEndsAt,
  type Week,
} from "@/domain/pay-runs";
import {
  formatCalendarDate,
  formatCents,
  sydneyDateKey,
  TIME_ZONE,
} from "@/lib/format";
import { renderInvoicePdf, type InvoicePdfData } from "@/lib/invoice-pdf";
import { invoicePartsFrom, weekLabel } from "@/lib/pay-run-format";
import {
  owedTimesheetIdsWith,
  planFingerprint,
  planPayRunWith,
  savePayRunWith,
  type PayRunPlan,
} from "@/lib/pay-runs";
import { createAdminClient } from "@/lib/supabase/admin";
import { allRows } from "@/lib/supabase/all-rows";

import { emailOnce } from "./email-once";
import { emailTemplate, notifyAdmins } from "./notifications";
import { getAllSettings } from "./settings";
import { costTimesheets } from "./timesheets";

/**
 * The weekly pay and billing run (brief §4.8). Rates, pay and the run's
 * lines are admin-only, so this works with the service-role key; admins
 * reach it through requireAdmin() pages and actions, and the scheduler
 * through the cron route. Businesses read their invoices themselves.
 */

type Admin = ReturnType<typeof createAdminClient>;

/** What's missing from our details that every tax invoice needs. */
function missingInvoiceDetails(settings: SettingsValues): string[] {
  const { company_details: company, bank_details: bank } = settings;
  return [
    !company.legal_name && "our legal name",
    !company.abn && "our ABN",
    !bank.account_name && "the bank account name",
    !bank.bsb && "the BSB",
    !bank.account_number && "the account number",
  ].filter((item): item is string => !!item);
}

export type PayRunPreview = {
  week: Week;
  /** The week's own run, once it's been done. */
  run: { id: string } | null;
  /**
   * What the week's run would pay and bill, or once it's been run, what a
   * catch-up would: what's become payable since (Audit 05).
   */
  plan: PayRunPlan;
  /** The plan's planFingerprint(), for issuing just what was checked. */
  fingerprint: string;
  /** When the week's pay is due (paydayOf()). */
  payday: string;
  missingDetails: string[];
};

/** Approved hours are paid as costed, so cost anything waiting first. */
async function costWaitingHours() {
  for (let i = 0; i < 10; i++) {
    const { costed } = await costTimesheets();
    if (costed < 500) return;
  }
}

/**
 * The run due now: the last full week, and what it would pay and bill. Once
 * it's been run, what's become payable since (held hours settled, hours
 * approved late) is a catch-up for the same week, paid straight away rather
 * than with the next week's (Audit 05). Runs are only ever of the last full
 * week, so no later week has been run.
 */
export async function previewPayRun(): Promise<PayRunPreview> {
  const admin = createAdminClient();
  const settings = await getAllSettings();
  const today = sydneyDateKey(new Date());
  const week = lastFullWeek(today);
  const { data: run, error } = await admin
    .from("pay_runs")
    .select("id")
    .eq("period_start", week.start)
    .eq("catch_up", false)
    .maybeSingle();
  if (error) throw new Error(`Couldn't load pay runs: ${error.message}`);
  await costWaitingHours();
  await costTimesheets(await owedTimesheetIdsWith(admin, week));
  const plan = await planPayRunWith(admin, week, settings, today);
  return {
    week,
    run,
    plan,
    fingerprint: planFingerprint(plan),
    payday: paydayOf(week, settings.weekly_run_day),
    missingDetails: missingInvoiceDetails(settings),
  };
}

/**
 * How many bookings a catch-up would pay now: what's become payable since
 * the last full week was run (Audit 05). None before it's run, as the
 * week's own run pays them.
 */
export async function catchUpWaiting(): Promise<number> {
  const admin = createAdminClient();
  const week = lastFullWeek(sydneyDateKey(new Date()));
  const { data: run, error } = await admin
    .from("pay_runs")
    .select("id")
    .eq("period_start", week.start)
    .eq("catch_up", false)
    .maybeSingle();
  if (error) throw new Error(`Couldn't load pay runs: ${error.message}`);
  if (!run) return 0;
  const { count, error: owedError } = await admin.rpc(
    "pay_run_candidates",
    { p_until: weekEndsAt(week, TIME_ZONE).toISOString() },
    { count: "exact", head: true },
  );
  if (owedError) throw new Error(`Couldn't count pay: ${owedError.message}`);
  return count ?? 0;
}

/** A reason the run can't go ahead, worded for the admin. */
export class PayRunProblem extends Error {}

/**
 * Runs the last full week, or once it's been run, a catch-up of what's
 * become payable since (`catchUp`; Audit 05): saves the lines and
 * invoices, then makes each invoice's PDF and emails it. `runBy` is the
 * admin, with the fingerprint of the plan they checked (`checked`), or null
 * when the scheduler runs the week.
 */
export async function runPayRun(
  runBy: string | null,
  checked?: string,
  catchUp = false,
) {
  const preview = await previewPayRun();
  if (preview.run && !catchUp) {
    throw new PayRunProblem("That week has already been run.");
  }
  if (!preview.run && catchUp) {
    throw new PayRunProblem(
      "That week hasn't been run yet. Reload the page to see it.",
    );
  }
  if (preview.missingDetails.length > 0) {
    throw new PayRunProblem(
      `Add ${preview.missingDetails.join(", ")} in Settings first.`,
    );
  }
  const plan = preview.plan;
  if (plan.lines.length === 0) {
    throw new PayRunProblem("There's nothing to pay or invoice for that week.");
  }
  if (checked !== undefined && checked !== preview.fingerprint) {
    throw new PayRunProblem(
      "The week's lines have changed since you checked them. Reload the page, check them again, then issue them.",
    );
  }
  let runId: string;
  try {
    runId = await savePayRunWith(createAdminClient(), plan, runBy, catchUp);
  } catch (error) {
    throw new PayRunProblem(
      error instanceof Error ? error.message : "The run couldn't be saved.",
    );
  }
  const sent = await finishInvoices(runId);
  return {
    runId,
    lines: plan.lines.length,
    invoices: plan.invoices.length,
    ...sent,
  };
}

/**
 * Tells our team when hours from the week or before can't be paid yet
 * (Codex re-check): they're queried, or wait for the same worker's earlier
 * hours that week or up to two days before, so nobody's pay waits without
 * us knowing.
 */
async function tellHeldPay(week: Week, plan: PayRunPlan) {
  const count = plan.queried + plan.held.length;
  if (count === 0) return;
  await notifyAdmins(
    "admin_pay_held",
    {
      week: weekLabel(week),
      timesheets: `${count} timesheet${count === 1 ? "" : "s"}`,
    },
    { url: "/admin/pay-runs", dedupeKey: `pay_held:${week.start}` },
  );
}

/**
 * The scheduled run (cron job "pay-run"): on the run day (a setting), tells
 * our team the last full week is ready to check and issue (owner,
 * 14/11/2026), or runs it straight away if `pay_run_automatic` is on. It
 * says when hours can't be paid yet (tellHeldPay()), and when the week was
 * run early, what a catch-up would pay (Audit 05); catch-ups are always
 * checked and issued by an admin. The morning job finishes any invoice an
 * attempt couldn't make or send (finishInvoices()).
 */
export async function scheduledPayRun() {
  const settings = await getAllSettings();
  if (!isRunDay(sydneyDateKey(new Date()), settings.weekly_run_day)) {
    return { skipped: "Not the run day" };
  }
  const preview = await previewPayRun();
  const { week, plan } = preview;
  await tellHeldPay(week, plan);
  const ready = {
    week: weekLabel(week),
    invoices: String(plan.invoices.length),
    total: formatCents(
      plan.invoices.reduce((sum, invoice) => sum + invoice.total_cents, 0),
    ),
  };
  if (preview.run) {
    if (plan.lines.length > 0) {
      await notifyAdmins(
        "admin_pay_catch_up",
        { ...ready, payday: formatCalendarDate(preview.payday) },
        { url: "/admin/pay-runs", dedupeKey: `pay_catch_up:${week.start}` },
      );
    }
    return { skipped: "Already run" };
  }
  if (preview.missingDetails.length > 0) {
    return { skipped: `Missing ${preview.missingDetails.join(", ")}` };
  }
  if (plan.lines.length === 0) return { skipped: "Nothing to pay" };
  if (!settings.pay_run_automatic) {
    await notifyAdmins("admin_pay_run_ready", ready, {
      url: "/admin/pay-runs",
      dedupeKey: `pay_run_ready:${week.start}`,
    });
    return { skipped: "Waiting for an admin to check and issue it" };
  }
  return runPayRun(null);
}

async function licencesFor(admin: Admin, states: string[]) {
  if (states.length === 0) return [];
  const { data, error } = await admin
    .from("licences")
    .select(
      "jurisdiction, licence_number, jurisdictions(show_licence_on_invoice)",
    )
    .in("jurisdiction", states)
    .eq("status", "active")
    .is("archived_at", null);
  if (error) throw new Error(`Couldn't load licences: ${error.message}`);
  return (data ?? [])
    .filter((row) => row.jurisdictions?.show_licence_on_invoice)
    .map((row) => `${row.jurisdiction} ${row.licence_number}`)
    .sort();
}

/** Everything printed on an invoice, from what the run saved. */
async function invoicePdfData(
  admin: Admin,
  invoiceId: string,
  settings: SettingsValues,
): Promise<{ data: InvoicePdfData; businessId: string }> {
  const [{ data: invoice, error }, lines] = await Promise.all([
    admin
      .from("invoices")
      .select(
        "number, issued_on, due_on, subtotal_cents, gst_cents, total_cents, business_id, pay_runs(period_start, period_end), businesses(legal_name, trading_name, abn, billing_contact_name, accounts_email)",
      )
      .eq("id", invoiceId)
      .single(),
    allRows("invoice lines", (from, to) =>
      admin
        .from("pay_run_lines")
        .select(
          "work_date, description, detail, hours, bill_cents, job_number, po_number, award, parts, assignments(shifts(jobs(sites(state))))",
        )
        .eq("invoice_id", invoiceId)
        .order("work_date")
        .order("description")
        .order("id")
        .range(from, to),
    ),
  ]);
  if (error || !invoice?.pay_runs || !invoice.businesses) {
    throw new Error(`Couldn't load invoice ${invoiceId}: ${error?.message}`);
  }
  const states = [
    ...new Set(
      lines.flatMap(
        (line) => line.assignments?.shifts?.jobs?.sites?.state ?? [],
      ),
    ),
  ];
  const company = settings.company_details;
  const bank = settings.bank_details;
  return {
    businessId: invoice.business_id,
    data: {
      number: invoice.number,
      issuedOn: invoice.issued_on,
      dueOn: invoice.due_on,
      week: {
        start: invoice.pay_runs.period_start,
        end: invoice.pay_runs.period_end,
      },
      from: {
        legalName: company.legal_name,
        abn: company.abn,
        address: company.address,
        email: company.email,
        phone: company.phone,
        licences: await licencesFor(admin, states),
      },
      to: {
        legalName: invoice.businesses.legal_name,
        tradingName: invoice.businesses.trading_name,
        abn: invoice.businesses.abn,
        contact: invoice.businesses.billing_contact_name,
        email: invoice.businesses.accounts_email,
      },
      lines: lines.map((line) => ({
        date: line.work_date,
        description: line.description,
        detail: line.detail,
        hours: Number(line.hours),
        amountCents: line.bill_cents,
        jobNumber: line.job_number,
        poNumber: line.po_number,
        award: line.award,
        parts: invoicePartsFrom(line.parts),
      })),
      subtotalCents: invoice.subtotal_cents,
      gstCents: invoice.gst_cents,
      totalCents: invoice.total_cents,
      bank: {
        accountName: bank.account_name,
        bsb: bank.bsb,
        accountNumber: bank.account_number,
      },
    },
  };
}

/** Makes an invoice's PDF and keeps it in the private invoices bucket. */
async function storeInvoicePdf(
  admin: Admin,
  invoiceId: string,
  settings: SettingsValues,
): Promise<{ pdf: Buffer; data: InvoicePdfData }> {
  const { data, businessId } = await invoicePdfData(admin, invoiceId, settings);
  const pdf = await renderInvoicePdf(data);
  const path = `${businessId}/${data.number}.pdf`;
  const { error } = await admin.storage
    .from("invoices")
    .upload(path, pdf, { contentType: "application/pdf", upsert: true });
  if (error) throw new Error(`Couldn't store ${data.number}: ${error.message}`);
  const { error: saveError } = await admin
    .from("invoices")
    .update({ pdf_path: path })
    .eq("id", invoiceId);
  if (saveError) throw new Error(`Couldn't save ${data.number}'s PDF path`);
  return { pdf, data };
}

/** An invoice's PDF as it was made, to send again. */
async function storedInvoicePdf(
  admin: Admin,
  invoiceId: string,
  settings: SettingsValues,
): Promise<{ pdf: Buffer; data: InvoicePdfData }> {
  const { data, businessId } = await invoicePdfData(admin, invoiceId, settings);
  const { data: file, error } = await admin.storage
    .from("invoices")
    .download(`${businessId}/${data.number}.pdf`);
  if (error || !file) {
    throw new Error(`Couldn't open ${data.number}'s PDF: ${error?.message}`);
  }
  return { pdf: Buffer.from(await file.arrayBuffer()), data };
}

/**
 * The invoice emails' values (src/config/notifications.ts has their words),
 * bar what's owed, which is read just before each goes (owedNow()).
 */
function invoiceValues(data: InvoicePdfData) {
  const contact = [data.from.email, data.from.phone].filter(Boolean);
  return {
    greeting: data.to.contact ? `Hi ${data.to.contact},` : "Hello,",
    number: data.number,
    period_end: formatCalendarDate(data.week.end),
    due: formatCalendarDate(data.dueOn),
    account_name: data.bank.accountName,
    bsb: data.bank.bsb,
    account_number: data.bank.accountNumber,
    questions:
      contact.length > 0
        ? `Questions about it? Contact us at ${contact.join(" or ")}.`
        : "",
  };
}

/**
 * What an invoice's email asks for, read just before it goes, with its
 * credit notes in the same request so the total and GST agree (Codex
 * re-check): what's left after any credit notes. Null once it's been paid
 * or credited in full, when no email asking for payment goes.
 */
async function owedNow(
  admin: Admin,
  invoiceId: string,
): Promise<{ total: string; gst: string } | null> {
  const { data, error } = await admin
    .from("invoices")
    .select(
      "status, total_cents, gst_cents, credited_cents, credit_notes(gst_cents)",
    )
    .eq("id", invoiceId)
    .single();
  if (error) throw new Error(`Couldn't load the invoice: ${error.message}`);
  const owed = owedOn(data);
  return owed
    ? { total: formatCents(owed.totalCents), gst: formatCents(owed.gstCents) }
    : null;
}

/**
 * Makes and emails each invoice that hasn't been yet, as an attempt may
 * have stopped part way: a run's, or every run's for the morning job
 * (Audit 05). Only unpaid ones are emailed, as the email asks for payment.
 * Safe to run again, and at the same time: each email goes once
 * (emailOnce()).
 */
export async function finishInvoices(runId?: string) {
  const admin = createAdminClient();
  const invoices = await allRows("invoices", (from, to) => {
    const query = admin
      .from("invoices")
      .select("id, status, pdf_path, emailed_at, businesses(accounts_email)")
      .or(UNFINISHED_INVOICES)
      .order("number")
      .range(from, to);
    return runId ? query.eq("pay_run_id", runId) : query;
  });
  if (invoices.length === 0) return { made: 0, emailed: 0, failed: 0 };
  const settings = await getAllSettings();
  let made = 0;
  let emailed = 0;
  let failed = 0;
  for (const invoice of invoices) {
    try {
      let stored: { pdf: Buffer; data: InvoicePdfData } | null = null;
      if (!invoice.pdf_path) {
        stored = await storeInvoicePdf(admin, invoice.id, settings);
        made++;
      }
      const to = invoice.businesses?.accounts_email;
      if (invoice.emailed_at || invoice.status !== "issued" || !to) continue;
      const sent = await emailOnce(
        admin,
        "invoices",
        invoice.id,
        to,
        async (idempotencyKey) => {
          const { pdf, data } =
            stored ?? (await storedInvoicePdf(admin, invoice.id, settings));
          const owed = await owedNow(admin, invoice.id);
          if (!owed) return "skip";
          const values = { ...invoiceValues(data), ...owed };
          await emailTemplate("invoice", to, values, {
            url: `/business/invoices/${invoice.id}`,
            attachments: [
              {
                filename: `${data.number}.pdf`,
                contentType: "application/pdf",
                content: pdf.toString("base64"),
              },
            ],
            idempotencyKey,
          });
        },
      );
      if (sent) emailed++;
    } catch (problem) {
      console.error(`Couldn't finish invoice ${invoice.id}`, problem);
      failed++;
    }
  }
  return { made, emailed, failed };
}

/**
 * Overdue reminders (the "invoice-reminders" job, each morning): emails each
 * business whose invoice is unpaid after its due date, with the invoice
 * attached, the day after it falls due and then every few days, up to
 * MAX_INVOICE_REMINDERS (reminderDue() in src/domain/pay-runs.ts). Each
 * invoice is claimed before its email goes, so a second call that morning
 * can't send it again; if the email fails, the claim is undone.
 */
export async function sendInvoiceReminders() {
  const admin = createAdminClient();
  const settings = await getAllSettings();
  const everyDays = settings.invoice_reminder_days;
  if (everyDays <= 0) return { skipped: "Reminders are off" };
  const today = sydneyDateKey(new Date());
  const invoices = await allRows("invoices", (from, to) =>
    admin
      .from("invoices")
      .select(
        "id, status, due_on, pdf_path, reminders_sent, last_reminder_on, businesses(accounts_email)",
      )
      .eq("status", "issued")
      .lt("due_on", today)
      .lt("reminders_sent", MAX_INVOICE_REMINDERS)
      .order("due_on")
      .order("number")
      .range(from, to),
  );
  let sent = 0;
  let failed = 0;
  for (const invoice of invoices) {
    const to = invoice.businesses?.accounts_email;
    if (!to || !invoice.pdf_path || !reminderDue(invoice, today, everyDays)) {
      continue;
    }
    const { data: claimed } = await admin
      .from("invoices")
      .update({
        reminders_sent: invoice.reminders_sent + 1,
        last_reminder_on: today,
      })
      .eq("id", invoice.id)
      .eq("reminders_sent", invoice.reminders_sent)
      .eq("status", "issued")
      .select("id");
    if (!claimed?.length) continue;
    const release = () =>
      admin
        .from("invoices")
        .update({
          reminders_sent: invoice.reminders_sent,
          last_reminder_on: invoice.last_reminder_on,
        })
        .eq("id", invoice.id);
    try {
      const stored = await storedInvoicePdf(admin, invoice.id, settings);
      // What's still owed, after any credit notes; none if it's been paid
      // since the list was read.
      const owed = await owedNow(admin, invoice.id);
      if (!owed) {
        await release();
        continue;
      }
      const values = { ...invoiceValues(stored.data), ...owed };
      await emailTemplate("invoice_overdue", to, values, {
        url: `/business/invoices/${invoice.id}`,
        attachments: [
          {
            filename: `${stored.data.number}.pdf`,
            contentType: "application/pdf",
            content: stored.pdf.toString("base64"),
          },
        ],
      });
      sent++;
    } catch (problem) {
      console.error(`Couldn't remind about invoice ${invoice.id}`, problem);
      await release();
      failed++;
    }
  }
  return { sent, failed };
}
