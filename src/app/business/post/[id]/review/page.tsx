import type { Metadata } from "next";
import Link from "next/link";

import { JobSummary } from "@/components/jobs/job-summary";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { POST_STEPS } from "@/domain/jobs";
import { launchWords } from "@/domain/launch";
import { hourlyBillCents, onCostPctFor, type StateCode } from "@/domain/pay";
import { estimateLines } from "@/domain/pricing";
import { dayTypeLabels } from "@/domain/rates";
import {
  dateKeyIn,
  formatCalendarDate,
  formatCents,
  formatHours,
  zoneOf,
} from "@/lib/format";
import { workersLabel } from "@/lib/job-format";
import {
  draftMissingSteps,
  loadDraft,
  loadJobDetails,
  postingProblem,
} from "@/server/jobs";
import { launchNotice } from "@/server/launch";
import { loadPricing } from "@/server/pricing";
import { getAllSettings } from "@/server/settings";

import { PostStepFrame } from "../frame";
import { ReviewForm } from "./review-form";

export const metadata: Metadata = { title: "Post work: check and post" };

export default async function ReviewStepPage({
  params,
}: PageProps<"/business/post/[id]/review">) {
  const { id } = await params;
  const { job, business, supabase } = await loadDraft(id);
  const [details, missing, problem, launchWhen, settings] = await Promise.all([
    loadJobDetails(job),
    draftMissingSteps(job),
    postingProblem(business),
    launchNotice(),
    getAllSettings(),
  ]);
  const state = details.site?.state as StateCode | undefined;
  const { data: blocked } = state
    ? await supabase.rpc("state_blocked", { p_state: state })
    : { data: false };
  // Nothing is posted beyond the date our rates are in for (Audit 05), each
  // shift's date read at its site, as post_job() does.
  const ratesUntil = settings.rates_checked_until;
  const beyondRates = details.shifts.some(
    (shift) => dateKeyIn(shift.starts_at, zoneOf(state)) > ratesUntil,
  );

  const estimate =
    state && job.category_id && details.shifts.length > 0
      ? (
          await loadPricing({
            businessId: business.id,
            categoryId: job.category_id,
            level: job.level,
            state,
          })
        ).estimate(
          details.shifts.map((shift) => ({
            start: new Date(shift.starts_at),
            end: new Date(shift.ends_at),
            breakMinutes: shift.break_minutes,
            urgent: job.type === "urgent",
          })),
          job.headcount,
        )
      : null;
  const breakdown = estimate?.ok
    ? estimateLines(
        estimate.quotes.map((quote) => quote.cost),
        job.headcount,
      )
    : null;
  const canPost =
    !problem &&
    missing.length === 0 &&
    !blocked &&
    !beyondRates &&
    !!estimate?.ok;
  // What overtime from a worker's other shifts would cost (owner,
  // 02/11/2026), for the choice about first-in shifts.
  const firstQuote = estimate?.ok ? estimate.quotes[0] : undefined;
  const overtime = firstQuote
    ? {
        rateCents: hourlyBillCents(
          firstQuote.rules.card,
          firstQuote.rules.billRule,
          onCostPctFor(firstQuote.rules, "overtime"),
          "overtime",
        ),
        dailyHours:
          (firstQuote.rules.card.award?.overtimeAfterMinutes ??
            Math.round(settings.daily_overtime_after_hours * 60)) / 60,
        weeklyHours: settings.weekly_overtime_after_hours,
      }
    : null;

  return (
    <PostStepFrame
      jobId={job.id}
      step="review"
      completed={job.steps}
      title="Check and post"
      description={`Check the details and the cost, then post. ${
        job.type === "urgent"
          ? "Workers who match are told straight away."
          : "Workers who match will see it in the app."
      }`}
    >
      <div className="space-y-6">
        {problem ? (
          <Alert variant="warning" className="max-w-2xl">
            <AlertDescription className="text-foreground">
              {problem}
            </AlertDescription>
          </Alert>
        ) : null}
        {missing.length > 0 ? (
          <Alert variant="warning" className="max-w-2xl">
            <AlertDescription className="text-foreground">
              Still to do:{" "}
              {missing.map((step, index) => (
                <span key={step}>
                  {index > 0 ? ", " : ""}
                  <Link
                    href={`/business/post/${job.id}/${step}`}
                    className="underline"
                  >
                    {POST_STEPS.find((s) => s.key === step)?.title}
                  </Link>
                </span>
              ))}
              .
            </AlertDescription>
          </Alert>
        ) : null}
        {blocked ? (
          <Alert variant="warning" className="max-w-2xl">
            <AlertDescription className="text-foreground">
              {launchWhen !== null ? (
                // Before we open for shifts (owner, 20/11/2026).
                launchWords(launchWhen).cantPostYet
              ) : (
                <>
                  We&apos;re not taking work in {state} yet. Choose a site in a
                  state we&apos;re open in, or contact us and we&apos;ll let you
                  know as soon as we open in {state}.
                </>
              )}
            </AlertDescription>
          </Alert>
        ) : null}
        {beyondRates ? (
          <Alert variant="warning" className="max-w-2xl">
            <AlertDescription className="text-foreground">
              Shifts after {formatCalendarDate(ratesUntil)} can&apos;t be posted
              yet: the award&apos;s new pay rates aren&apos;t in our prices yet.
              Choose dates up to {formatCalendarDate(ratesUntil)}, or keep this
              draft and post it once they are.
            </AlertDescription>
          </Alert>
        ) : null}

        <JobSummary
          job={job}
          details={details}
          changeHref={(step) => `/business/post/${job.id}/${step}`}
        />

        <section
          aria-labelledby="estimate"
          className="space-y-3 rounded-xl border bg-card p-5"
        >
          <h2 id="estimate" className="text-lg font-semibold">
            Cost estimate
          </h2>
          {estimate?.ok && breakdown ? (
            <>
              <p className="text-2xl font-bold">
                {formatCents(estimate.totals.totalCents)}{" "}
                <span className="text-base font-normal text-muted-foreground">
                  including GST
                </span>
              </p>
              <p className="text-sm text-muted-foreground">
                {formatCents(estimate.totals.billCents)} plus GST of{" "}
                {formatCents(estimate.totals.gstCents)}, for{" "}
                {workersLabel(job.headcount)} over{" "}
                {details.shifts.length === 1
                  ? "1 shift"
                  : `${details.shifts.length} shifts`}{" "}
                ({formatHours(estimate.totals.paidMinutes)} in all).
              </p>
              <p className="text-sm text-muted-foreground">
                We invoice weekly for the hours approved, at least{" "}
                {estimate.quotes[0]!.rules.minEngagementMinutes / 60} hours a
                shift for each worker, with any overtime and allowances they
                earn.
              </p>
              <details className="rounded-md border bg-card">
                <summary className="flex min-h-11 cursor-pointer items-center px-3 text-sm font-medium text-primary underline-offset-4 hover:underline">
                  How we worked this out
                </summary>
                <div className="space-y-2 border-t p-3">
                  <Table label="Estimate by rate" bare>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Rate</TableHead>
                        <TableHead className="text-right">Hours</TableHead>
                        <TableHead className="text-right">Per hour</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {breakdown.lines.map((line) => (
                        <TableRow key={`${line.type}-${line.kind}`}>
                          <TableCell>
                            {dayTypeLabels[line.type]}
                            {line.kind === "minimum"
                              ? " (minimum engagement)"
                              : ""}
                          </TableCell>
                          <TableCell className="text-right">
                            {formatHours(line.minutes)}
                          </TableCell>
                          <TableCell className="text-right">
                            {line.billRateCents === null
                              ? "Varies"
                              : formatCents(line.billRateCents)}
                          </TableCell>
                          <TableCell className="text-right">
                            {formatCents(line.billCents)}
                          </TableCell>
                        </TableRow>
                      ))}
                      {breakdown.allowances.map((allowance) => (
                        <TableRow key={allowance.name}>
                          <TableCell>{allowance.name}</TableCell>
                          <TableCell className="text-right">
                            {allowance.count === 1
                              ? "1 shift"
                              : `${allowance.count} shifts`}
                          </TableCell>
                          <TableCell />
                          <TableCell className="text-right">
                            {formatCents(allowance.billCents)}
                          </TableCell>
                        </TableRow>
                      ))}
                      {breakdown.urgentBillCents > 0 ? (
                        <TableRow>
                          <TableCell>Urgent call-out loading</TableCell>
                          <TableCell />
                          <TableCell />
                          <TableCell className="text-right">
                            {formatCents(breakdown.urgentBillCents)}
                          </TableCell>
                        </TableRow>
                      ) : null}
                    </TableBody>
                    <TableFooter>
                      <TableRow>
                        <TableCell>Excluding GST</TableCell>
                        <TableCell />
                        <TableCell />
                        <TableCell className="text-right">
                          {formatCents(estimate.totals.billCents)}
                        </TableCell>
                      </TableRow>
                    </TableFooter>
                  </Table>
                  <p className="text-sm text-muted-foreground">
                    Any weekend, public holiday, night and overtime rates these
                    hours reach are included, as are allowances the award pays
                    on every shift.
                    {details.shifts.length > 1
                      ? ` Each shift is priced on its own, so if one worker does several and goes past ${settings.weekly_overtime_after_hours} ordinary hours in a week, the overtime is extra.`
                      : ""}
                  </p>
                </div>
              </details>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {estimate && !estimate.ok
                ? `We can't price this yet: ${estimate.problem} Contact us and we'll sort it out.`
                : "Add the site, type of work and dates to see the cost."}
            </p>
          )}
        </section>

        <ReviewForm
          jobId={job.id}
          fillMode={job.fill_mode}
          favouritesFirst={job.favourites_first_minutes}
          calloutAlertMinutes={
            job.type === "urgent"
              ? (await getAllSettings()).callout_alert_minutes
              : null
          }
          canPost={canPost}
          allowOvertime={job.allow_overtime}
          poNumber={job.po_number}
          overtime={overtime}
        />
      </div>
    </PostStepFrame>
  );
}
