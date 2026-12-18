import { Banknote } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { ConfirmAction } from "@/components/forms/confirm-action";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { requireAdmin } from "@/lib/auth";
import {
  formatCalendarDate,
  formatCents,
  formatDateTime,
  formatDayShort,
  sydneyDateKey,
  zoneOf,
} from "@/lib/format";
import { weekLabel } from "@/lib/pay-run-format";
import { createClient } from "@/lib/supabase/server";
import { previewPayRun } from "@/server/pay-runs";
import { getAllSettings } from "@/server/settings";

import { runPay } from "./actions";

export const metadata: Metadata = { title: "Pay runs" };

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="space-y-1 rounded-lg border bg-card p-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold">{value}</dd>
    </div>
  );
}

/**
 * The weekly pay and billing run (brief §4.8): the week due to be run,
 * with what it would pay and invoice, or once it's been run, a catch-up of
 * what's become payable since (Audit 05), and the runs so far.
 */
export default async function PayRunsPage() {
  await requireAdmin();
  const supabase = await createClient();
  const [preview, settings, { data: runs }] = await Promise.all([
    previewPayRun(),
    getAllSettings(),
    supabase
      .from("pay_runs")
      .select(
        "id, period_start, period_end, catch_up, created_at, line_count, pay_cents, bill_cents, gst_cents, profiles(full_name), invoices(status)",
      )
      .order("period_start", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(52),
  ]);
  const { plan } = preview;
  const businessIds = plan.invoices.map((invoice) => invoice.business_id);
  const { data: businesses } = businessIds.length
    ? await supabase
        .from("businesses")
        .select("id, legal_name, trading_name")
        .in("id", businessIds)
    : { data: [] };
  const businessName = new Map(
    (businesses ?? []).map((b) => [b.id, b.trading_name || b.legal_name]),
  );
  const runDay =
    settings.weekly_run_day[0]!.toUpperCase() +
    settings.weekly_run_day.slice(1);
  const workers = new Set(
    plan.lines.filter((l) => l.pay_cents > 0).map((l) => l.worker_id),
  ).size;
  // A catch-up is paid by the week's run day, or straight away once it's
  // passed (Audit 05).
  const payday = `${runDay} ${formatCalendarDate(preview.payday)}`;
  const paydayPassed = preview.payday < sydneyDateKey(new Date());
  const notes = [
    plan.waiting > 0 &&
      `${plural(plan.waiting, "timesheet")} from this week or before ${plan.waiting === 1 ? "is" : "are"} still waiting for the business to approve. ${plan.waiting === 1 ? "It goes" : "They go"} in a later run.`,
    plan.queried > 0 && (
      <>
        {plural(plan.queried, "queried timesheet")}{" "}
        {plan.queried === 1 ? "is" : "are"} waiting for our team. Settle{" "}
        {plan.queried === 1 ? "it" : "them"} in{" "}
        <Link href="/admin/queues" className="underline underline-offset-4">
          Queues
        </Link>{" "}
        to include {plan.queried === 1 ? "it" : "them"}.
      </>
    ),
    // Each with a link, to find the worker's earlier hours (Codex targeted
    // re-check).
    plan.held.length > 0 && (
      <>
        {`${plural(plan.held.length, "approved timesheet")} ${plan.held.length === 1 ? "waits" : "wait"} for the hours of another of the same worker's shifts: one booked earlier that week, which decides what's overtime, or one up to two days before, which decides whether they had the rest between shifts. ${plan.held.length === 1 ? "It goes" : "They go"} in the first run after those are settled.`}
        <ul className="list-[circle] space-y-1 pl-5">
          {plan.held.map((hours) => (
            <li key={hours.timesheetId}>
              <Link
                href={`/admin/timesheets/${hours.timesheetId}`}
                className="underline underline-offset-4"
              >
                {hours.worker},{" "}
                {formatDayShort(hours.startAt, zoneOf(hours.state))}
              </Link>
            </li>
          ))}
        </ul>
      </>
    ),
    plan.skipped > 0 &&
      `${plural(plan.skipped, "booking")} can't be worked out because ${plan.skipped === 1 ? "its" : "their"} rates are missing. ${plan.skipped === 1 ? "It's" : "They're"} left out.`,
    plan.missingPayrollIds.length > 0 &&
      `No payroll employee ID yet for ${plan.missingPayrollIds.join(", ")}. Add it before importing the payroll file.`,
  ].filter(Boolean);
  const noteList = (
    <ul className="list-disc space-y-1 pl-5">
      {notes.map((note, index) => (
        <li key={index}>{note}</li>
      ))}
    </ul>
  );

  return (
    <div className="space-y-8">
      <PageHeader
        title="Pay runs"
        description={
          settings.pay_run_automatic
            ? `Each week's invoices and payroll file, issued automatically each ${runDay} for the Monday to Sunday before. Once a week is over you can also issue it here.`
            : `Each week's invoices and payroll file. Each ${runDay} we email you when the Monday to Sunday before is ready: check each business's invoice below, then issue them. Nothing goes to businesses until you do.`
        }
      />

      <section aria-labelledby="due" className="space-y-4">
        <h2 id="due" className="text-lg font-semibold">
          Week of {weekLabel(preview.week)}
        </h2>
        {preview.run ? (
          <Alert variant="success">
            <AlertDescription>
              This week has been run.{" "}
              <Link
                href={`/admin/pay-runs/${preview.run.id}`}
                className="font-medium underline underline-offset-4"
              >
                See the run
              </Link>
            </AlertDescription>
          </Alert>
        ) : null}
        {preview.missingDetails.length > 0 ? (
          <Alert variant="warning">
            <AlertTitle>Our details are needed first</AlertTitle>
            <AlertDescription>
              <p>
                Every tax invoice shows them. Add{" "}
                {preview.missingDetails.join(", ")} under Pay and billing in{" "}
                <Link
                  href="/admin/settings"
                  className="underline underline-offset-4"
                >
                  Settings
                </Link>
                .
              </p>
            </AlertDescription>
          </Alert>
        ) : plan.lines.length === 0 ? (
          notes.length > 0 ? (
            // Held, queried or waiting hours mean pay is owed but can't go
            // yet: say so rather than "nothing to pay" (Codex re-check), and
            // after the run too (Audit 05).
            <Alert variant="warning">
              <AlertTitle>Nothing can be paid yet</AlertTitle>
              <AlertDescription>{noteList}</AlertDescription>
            </Alert>
          ) : preview.run ? null : (
            <EmptyState
              icon={Banknote}
              title="Nothing to pay yet"
              description="No approved hours or late cancellations from this week or before are waiting to be paid."
            />
          )
        ) : (
          <>
            {preview.run ? (
              <div className="space-y-3">
                <h3 className="font-semibold">Catch-up</h3>
                <p className="text-sm text-muted-foreground">
                  These became payable after the week was run: held hours now
                  settled, or hours approved late. They get their own invoices
                  and payroll file, for an extra pay, so nobody waits for next
                  week&apos;s run.
                </p>
                <Alert variant={paydayPassed ? "warning" : "info"}>
                  <AlertDescription>
                    {paydayPassed
                      ? `Their pay was due on ${payday}, the week's run day: issue them and pay them straight away.`
                      : `Pay them by ${payday}, the week's run day.`}
                  </AlertDescription>
                </Alert>
              </div>
            ) : null}
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Fact
                label="Lines"
                value={`${plan.lines.length} (${plural(workers, "worker")} paid)`}
              />
              <Fact
                label="Pay, before tax"
                value={formatCents(
                  plan.lines.reduce((sum, l) => sum + l.pay_cents, 0),
                )}
              />
              <Fact label="Invoices" value={plan.invoices.length} />
              <Fact
                label="Billed, with GST"
                value={formatCents(
                  plan.invoices.reduce((sum, i) => sum + i.total_cents, 0),
                )}
              />
            </dl>
            {notes.length > 0 ? (
              <Alert variant="info">
                <AlertTitle>Before you issue it</AlertTitle>
                <AlertDescription>{noteList}</AlertDescription>
              </Alert>
            ) : null}
            <Table
              label={
                preview.run
                  ? "Invoices this catch-up will raise"
                  : "Invoices this run will raise"
              }
            >
              <TableHeader>
                <TableRow>
                  <TableHead>Business</TableHead>
                  <TableHead className="text-right">Lines</TableHead>
                  <TableHead className="text-right">Before GST</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead>Due</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {plan.invoices.map((invoice) => (
                  <TableRow key={invoice.business_id}>
                    <TableCell className="font-medium">
                      {businessName.get(invoice.business_id) ?? "Business"}
                    </TableCell>
                    <TableCell className="text-right">
                      {
                        plan.lines.filter(
                          (l) => l.business_id === invoice.business_id,
                        ).length
                      }
                    </TableCell>
                    <TableCell className="text-right">
                      {formatCents(invoice.subtotal_cents)}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatCents(invoice.total_cents)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {formatCalendarDate(invoice.due_on)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <section aria-labelledby="check" className="space-y-3">
              <h3 id="check" className="font-semibold">
                Check each invoice
              </h3>
              {plan.invoices.map((invoice) => {
                const lines = plan.lines.filter(
                  (l) => l.business_id === invoice.business_id,
                );
                const name =
                  businessName.get(invoice.business_id) ?? "Business";
                return (
                  <details
                    key={invoice.business_id}
                    className="rounded-xl border bg-card p-4"
                  >
                    <summary className="cursor-pointer font-medium">
                      {name}: {plural(lines.length, "line")},{" "}
                      {formatCents(invoice.total_cents)} with GST
                    </summary>
                    <ul className="mt-3 space-y-2 text-sm">
                      {lines.map((line, index) => (
                        <li
                          key={`${line.assignment_id}-${index}`}
                          className="flex flex-wrap justify-between gap-x-4 border-t pt-2"
                        >
                          <span>
                            <span className="block">{line.description}</span>
                            <span className="block text-muted-foreground">
                              {line.detail}
                            </span>
                          </span>
                          <span className="whitespace-nowrap">
                            {line.hours} h · {formatCents(line.bill_cents)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </details>
                );
              })}
            </section>
            <ConfirmAction
              trigger={
                <Button>
                  {preview.run
                    ? "Issue catch-up invoices and payroll file"
                    : "Issue invoices and payroll file"}
                </Button>
              }
              title={
                preview.run
                  ? `Issue a catch-up for the week of ${weekLabel(preview.week)}?`
                  : `Issue the week of ${weekLabel(preview.week)}?`
              }
              description={`This emails ${plural(plan.invoices.length, "invoice")} to each business's accounts email and saves ${preview.run ? "a payroll file of its own, for an extra pay" : "the payroll file"} (${plural(plan.lines.length, "line")}). The hours in it can't be changed afterwards.`}
              confirmLabel="Issue them"
              variant="default"
              action={runPay.bind(null, preview.fingerprint, !!preview.run)}
            />
          </>
        )}
      </section>

      <section aria-labelledby="earlier" className="space-y-3">
        <h2 id="earlier" className="text-lg font-semibold">
          Runs so far
        </h2>
        {runs?.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Week</TableHead>
                <TableHead>Run</TableHead>
                <TableHead className="text-right">Lines</TableHead>
                <TableHead className="text-right">Pay</TableHead>
                <TableHead className="text-right">Billed, with GST</TableHead>
                <TableHead>Invoices paid</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.map((run) => (
                <TableRow key={run.id}>
                  <TableCell className="font-medium whitespace-nowrap">
                    <Link
                      href={`/admin/pay-runs/${run.id}`}
                      className="underline-offset-4 hover:underline"
                    >
                      {weekLabel({
                        start: run.period_start,
                        end: run.period_end,
                      })}
                      {run.catch_up ? ", catch-up" : ""}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {formatDateTime(run.created_at)},{" "}
                    {run.profiles?.full_name ?? "on schedule"}
                  </TableCell>
                  <TableCell className="text-right">{run.line_count}</TableCell>
                  <TableCell className="text-right">
                    {formatCents(run.pay_cents)}
                  </TableCell>
                  <TableCell className="text-right">
                    {formatCents(run.bill_cents + run.gst_cents)}
                  </TableCell>
                  <TableCell>
                    {run.invoices.filter((i) => i.status === "paid").length} of{" "}
                    {run.invoices.length}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="text-sm text-muted-foreground">No runs yet.</p>
        )}
      </section>
    </div>
  );
}
