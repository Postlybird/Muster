import {
  ArrowLeft,
  CalendarPlus,
  MapPin,
  Navigation,
  SearchX,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { ActionButton } from "@/components/forms/action-button";
import { OvertimeNote } from "@/components/jobs/overtime-note";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { shiftsLabel } from "@/domain/bookings";
import {
  FILL_MODES_FOR_WORKERS,
  JOB_TYPES,
  PPE_SUPPLIERS_FOR_WORKERS,
} from "@/domain/jobs";
import { ratingSummary } from "@/domain/ratings";
import { requireRole } from "@/lib/auth";
import { formatCents, formatDayShort, formatTime, zoneOf } from "@/lib/format";
import { shiftHours } from "@/lib/job-format";
import {
  attendanceOf,
  byReason,
  cancellable,
  liveShift,
} from "@/lib/my-shifts";
import { distanceLabel } from "@/lib/offers";
import { formatAuPhone } from "@/lib/phone";
import { createClient } from "@/lib/supabase/server";
import { overtimeOfBookings } from "@/server/overtime";
import { getAllSettings } from "@/server/settings";

import { withdrawApplications } from "./actions";
import { CancelBookingsForm } from "./cancel-bookings-form";
import { ClockCard } from "./clock-card";
import { ApplicationNoteForm } from "./application-note-form";
import { TakeShiftsForm } from "./take-shifts-form";

export const metadata: Metadata = { title: "Shift details" };

function Section({
  id,
  title,
  children,
  className = "bg-card",
}: {
  id: string;
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-labelledby={id}
      className={`space-y-2 rounded-xl border p-4 ${className}`}
    >
      <h2 id={id} className="font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** A list, or a fallback sentence when it's empty. */
function List({ items, empty }: { items: string[]; empty: string }) {
  if (items.length === 0) return <p className="text-sm">{empty}</p>;
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

function Notes({ label, text }: { label: string; text: string | null }) {
  if (!text?.trim()) return null;
  return (
    <p className="text-sm [overflow-wrap:anywhere] whitespace-pre-line">
      <span className="font-medium">{label}:</span> {text}
    </p>
  );
}

type ShiftTimes = {
  shift_id: string;
  starts_at: string;
  ends_at: string;
  break_minutes: number;
  estimate_cents: number | null;
  /** Whether its amount includes the call-out loading (Codex targeted re-check). */
  callout_loading: boolean | null;
};

/** The hours (in the site's time zone), break and estimated pay. */
function shiftDetail(shift: ShiftTimes, timeZone: string): string {
  const parts = [shiftHours(shift, timeZone)];
  if (shift.break_minutes) parts.push(`${shift.break_minutes}-minute break`);
  if (shift.estimate_cents !== null) {
    parts.push(
      `about ${formatCents(shift.estimate_cents)}${shift.callout_loading ? " with the call-out loading" : ""}`,
    );
  }
  return parts.join(" · ");
}

function ShiftList({
  shifts,
  timeZone,
}: {
  shifts: ShiftTimes[];
  timeZone: string;
}) {
  return (
    <ul className="divide-y text-sm">
      {shifts.map((shift) => (
        <li
          key={shift.shift_id}
          className="flex flex-wrap gap-x-2 py-2 first:pt-0 last:pb-0"
        >
          <span className="font-medium">
            {formatDayShort(shift.starts_at, timeZone)}
          </span>
          <span className="text-muted-foreground">
            {shiftDetail(shift, timeZone)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Bookings that ended and why, each day with its own reason (Codex
 * follow-up, 72): one sentence when they share a reason, else a list.
 */
function EndedDays({
  what,
  groups,
  label,
  timeZone,
  after,
}: {
  what: string;
  groups: { reason: string; bookings: { starts_at: string }[] }[];
  label: string;
  timeZone: string;
  after?: string;
}) {
  const days = (group: (typeof groups)[number]) =>
    group.bookings.map((s) => formatDayShort(s.starts_at, timeZone)).join(", ");
  const why = (group: (typeof groups)[number]) =>
    group.reason ? ` ${label} ${group.reason}` : "";
  const [only] = groups;
  if (groups.length === 1 && only) {
    return `${what} (${days(only)}).${why(only)}${after ? ` ${after}` : ""}`;
  }
  return (
    <>
      <p>{what}:</p>
      <ul className="list-disc space-y-1 pl-5">
        {groups.map((group) => (
          <li key={group.reason}>
            {days(group)}.{why(group)}
          </li>
        ))}
      </ul>
      {after ? <p>{after}</p> : null}
    </>
  );
}

/** A job that's been filled or taken down, e.g. from an old text's link. */
function Gone() {
  return (
    <div className="space-y-6">
      <PageHeader title="This work isn't available" />
      <EmptyState
        icon={SearchX}
        title="It's been filled or taken down"
        description="Shifts you can still take are under Find shifts."
        action={
          <Button asChild variant="outline">
            <Link href="/worker/shifts">Find shifts</Link>
          </Button>
        }
      />
    </div>
  );
}

/**
 * One job, from the worker's side (brief §4.4): everything they need to
 * decide, and a way to apply or accept. Once they're booked, the address,
 * who to report to and the photos appear.
 */
export default async function WorkerJobPage({
  params,
  searchParams,
}: PageProps<"/worker/shifts/[id]">) {
  const { id } = await params;
  const { reported } = await searchParams;
  const user = await requireRole("worker");
  const supabase = await createClient();
  const [{ data: offers }, { data: mine }, { data: job }] = await Promise.all([
    supabase.rpc("my_shift_offers", { p_job_id: id }),
    supabase.rpc("my_shifts", { p_job_id: id }),
    supabase.rpc("my_job", { p_job_id: id }).maybeSingle(),
  ]);
  if (!job) return <Gone />;
  // Times are the site's local time, wherever the worker is.
  const siteZone = zoneOf(job.state);
  // An open shift on a call-out is offered at the call-out price; a
  // booking's or application's amount says for itself, as work made a
  // call-out after a booking keeps that booking's (Codex re-check).
  const open = (offers ?? []).map((shift) => ({
    ...shift,
    callout_loading: shift.job_type === "urgent",
  }));
  const booked = (mine ?? []).filter(
    (s) => s.assignment_status === "confirmed",
  );
  // Overtime from their other shifts with us (owner, 02/11/2026).
  const overtime = await overtimeOfBookings(
    booked.flatMap((shift) =>
      shift.assignment_id ? [shift.assignment_id] : [],
    ),
  );
  const applied = (mine ?? []).filter(
    (s) => s.application_status === "applied",
  );
  const declined = (mine ?? []).filter(
    (s) => s.application_status === "declined",
  );
  // The note sent with their applications (one per job).
  const { data: sent } = applied.length
    ? await supabase
        .from("applications")
        .select("note")
        .in(
          "shift_id",
          applied.map((s) => s.shift_id),
        )
        .eq("status", "applied")
        .not("note", "is", null)
        .limit(1)
        .maybeSingle()
    : { data: null };
  const note = sent?.note ?? null;
  const cancelledByBusiness = (mine ?? []).filter(
    (s) => s.assignment_status === "cancelled_by_business",
  );
  const removed = (mine ?? []).filter(
    (s) => s.assignment_status === "cancelled_by_admin",
  );
  // Why the business cancelled, or our team took them off, which their
  // message leaves off phone screens (Codex pre-pilot and focused
  // re-checks). Only the worker and our team can read a booking's reason.
  const ended = [...cancelledByBusiness, ...removed];
  const { data: reasons } = ended.length
    ? await supabase.rpc("my_cancellation_reasons", {
        p_assignment_ids: ended.flatMap((s) =>
          s.assignment_id ? [s.assignment_id] : [],
        ),
      })
    : { data: null };
  const cancelledWhy = byReason(cancelledByBusiness, reasons ?? []);
  const removedWhy = byReason(removed, reasons ?? []);
  const hourly =
    open[0]?.hourly_cents ??
    booked[0]?.hourly_cents ??
    applied[0]?.hourly_cents ??
    null;
  const distance = distanceLabel(open[0]?.distance_km ?? null, "from home");
  const urgent = job.job_type === "urgent";
  const address = [
    job.address_line1,
    [job.suburb, job.state, job.postcode].filter(Boolean).join(" "),
  ]
    .filter(Boolean)
    .join(", ");
  // The shift on now, for clocking in and out (brief §4.6), and when that
  // was, so the clock card can tell when it's out of date (77).
  const readAt = new Date();
  const live = liveShift(booked, readAt);
  const [{ data: events }, { data: timesheet }] = live?.assignment_id
    ? await Promise.all([
        supabase
          .from("attendance_events")
          .select("kind, occurred_at")
          .eq("assignment_id", live.assignment_id),
        supabase
          .from("timesheets")
          .select("id, status, recorded_finish")
          .eq("assignment_id", live.assignment_id)
          .maybeSingle(),
      ])
    : [{ data: null }, { data: null }];
  const attendance = attendanceOf(events ?? []);
  // Once the hours are in, only a clock-out completing hours made from
  // the roster can change them (brief §4.6).
  const canClock =
    !timesheet ||
    (timesheet.status === "submitted" && timesheet.recorded_finish === null);
  // Clocking in and out, and what's saved on the phone for this job, which
  // shows after the shift too (Codex re-check).
  const clock = (
    <ClockCard
      key={user.id}
      jobId={id}
      userId={user.id}
      live={
        live?.assignment_id && attendance.next && canClock
          ? {
              assignmentId: live.assignment_id,
              startsAt: live.starts_at,
              next: attendance.next,
            }
          : null
      }
      renderedAt={readAt.getTime()}
      timeZone={siteZone}
    />
  );
  // Booked shifts still to start can be cancelled (brief §4.5).
  const lateHours = booked.length
    ? (await getAllSettings()).worker_late_cancel_hours
    : 0;
  const toCancel = cancellable(booked, lateHours, new Date()).map((b) => ({
    id: b.assignmentId,
    day: formatDayShort(b.shift.starts_at, siteZone),
    detail: shiftDetail(b.shift, siteZone),
    late: b.late,
  }));
  const photos = job.booked
    ? await Promise.all(
        job.photo_paths.map(async (path) => {
          const { data } = await supabase.storage
            .from("job-photos")
            .createSignedUrl(path, 600);
          return data?.signedUrl ?? null;
        }),
      )
    : [];

  return (
    <div className="space-y-4">
      <Link
        href={
          booked.length || applied.length
            ? "/worker/my-shifts"
            : "/worker/shifts"
        }
        className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {booked.length || applied.length ? "My shifts" : "All shifts"}
      </Link>
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight">
            {job.category_name}
          </h1>
          {urgent ? (
            <Badge variant="warning">{JOB_TYPES.urgent.label}</Badge>
          ) : null}
        </div>
        <p className="text-muted-foreground">
          for {job.business_name}
          {job.business_rating !== null
            ? `, ${ratingSummary(Number(job.business_rating), job.business_rating_count)}`
            : ""}
        </p>
      </div>

      {reported ? (
        <Alert variant="success">
          <AlertDescription>
            Thanks. We&apos;ve told our team about the safety issue and
            we&apos;ll be in touch. If anyone is in danger, call 000.
          </AlertDescription>
        </Alert>
      ) : null}

      {live?.assignment_id ? (
        <Section
          id="today"
          title={`On now: ${formatDayShort(live.starts_at, siteZone)}, ${shiftHours(live, siteZone)}`}
          className="border-primary/30 bg-card"
        >
          {attendance.startedAt ? (
            <p className="text-sm">
              {attendance.confirmedByBusiness
                ? `The business confirmed you arrived at ${formatTime(attendance.startedAt, siteZone)}.`
                : `Clocked in at ${formatTime(attendance.startedAt, siteZone)}.`}
              {attendance.clockedOutAt
                ? ` Clocked out at ${formatTime(attendance.clockedOutAt, siteZone)}. Your hours go to the business to approve.`
                : ""}
            </p>
          ) : null}
          {timesheet && canClock ? (
            <p className="text-sm">
              You didn&apos;t clock out, so your timesheet uses the rostered
              finish. If you finished later, clock out now.
            </p>
          ) : null}
          {clock}
          {timesheet ? (
            <Link
              href={`/worker/timesheets/${timesheet.id}`}
              className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4"
            >
              See your timesheet
            </Link>
          ) : null}
        </Section>
      ) : (
        clock
      )}

      {booked.length > 0 ? (
        <Section
          id="booked"
          title={`You're booked on ${shiftsLabel(booked.length)}`}
          className="border-success/30 bg-success-soft"
        >
          <ShiftList shifts={booked} timeZone={siteZone} />
          {booked.flatMap((shift) => {
            const facts = shift.assignment_id
              ? overtime.get(shift.assignment_id)
              : undefined;
            return facts
              ? [
                  <OvertimeNote
                    key={`overtime-${shift.shift_id}`}
                    facts={facts}
                    day={formatDayShort(shift.starts_at, siteZone)}
                    audience="worker"
                    when="is"
                  />,
                ]
              : [];
          })}
          <div className="space-y-1 border-t pt-3">
            <p className="flex items-start gap-1 font-medium [overflow-wrap:anywhere]">
              <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
              {address}
            </p>
            {job.report_to_name ? (
              <p className="text-sm">
                Report to {job.report_to_name}
                {job.report_to_phone ? (
                  <>
                    {" "}
                    on{" "}
                    <a
                      href={`tel:${job.report_to_phone}`}
                      className="font-medium text-primary underline underline-offset-4"
                    >
                      {formatAuPhone(job.report_to_phone)}
                    </a>
                  </>
                ) : null}
                .
              </p>
            ) : null}
            <Notes label="Getting in" text={job.access_notes} />
            <Notes label="Parking" text={job.parking_notes} />
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button asChild variant="outline">
              <a
                href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`}
                target="_blank"
                rel="noreferrer"
              >
                <Navigation aria-hidden />
                Directions
              </a>
            </Button>
            <Button asChild variant="outline">
              <a href={`/worker/shifts/${id}/calendar`} download>
                <CalendarPlus aria-hidden />
                Add to calendar
              </a>
            </Button>
          </div>
          {photos.some(Boolean) ? (
            <ul className="grid grid-cols-3 gap-2 pt-2">
              {photos.map((url, index) =>
                url ? (
                  <li key={url}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed links */}
                    <img
                      src={url}
                      alt={`Photo ${index + 1} of the work`}
                      className="aspect-square w-full rounded-md object-cover"
                    />
                  </li>
                ) : null,
              )}
            </ul>
          ) : null}
          {toCancel.length > 0 ? (
            <CancelBookingsForm
              jobId={id}
              bookings={toCancel}
              lateHours={lateHours}
            />
          ) : null}
        </Section>
      ) : null}

      {applied.length > 0 ? (
        <Section
          id="applied"
          title={`Applied for ${shiftsLabel(applied.length)}`}
        >
          <ShiftList shifts={applied} timeZone={siteZone} />
          <p className="text-sm text-muted-foreground">
            Waiting for {job.business_name} to choose. We&apos;ll let you know
            if you&apos;re picked.
          </p>
          {note ? (
            <p className="text-sm">
              <span className="text-muted-foreground">Your note: </span>
              {note}
            </p>
          ) : null}
          <details className="rounded-lg border bg-card p-3">
            <summary className="min-h-11 cursor-pointer content-center text-sm font-medium text-primary">
              {note ? "Change your note" : "Add a note for the business"}
            </summary>
            <div className="pt-3">
              <ApplicationNoteForm jobId={id} note={note} />
            </div>
          </details>
          <ActionButton
            variant="outline"
            action={withdrawApplications.bind(null, id)}
            pendingText="Withdrawing…"
          >
            Withdraw application
          </ActionButton>
        </Section>
      ) : null}

      {cancelledByBusiness.length > 0 ? (
        <Alert variant="warning">
          <AlertDescription>
            <EndedDays
              what={`${job.business_name} cancelled ${
                cancelledByBusiness.length === 1
                  ? "your booking"
                  : `${cancelledByBusiness.length} of your bookings`
              }`}
              groups={cancelledWhy}
              label="Their reason:"
              timeZone={siteZone}
            />
          </AlertDescription>
        </Alert>
      ) : null}

      {removed.length > 0 ? (
        <Alert variant="warning">
          <AlertDescription>
            <EndedDays
              what={`Our team took you off ${
                removed.length === 1
                  ? "this booking"
                  : `${removed.length} of your bookings`
              }`}
              groups={removedWhy}
              label="Why:"
              timeZone={siteZone}
              after="It doesn't count against your reliability."
            />
          </AlertDescription>
        </Alert>
      ) : null}

      {declined.length > 0 && open.length === 0 && booked.length === 0 ? (
        <Alert variant="info">
          <AlertDescription>
            {declined.length === 1
              ? "The shift you applied for has been filled."
              : `The ${declined.length} shifts you applied for have been filled.`}
          </AlertDescription>
        </Alert>
      ) : null}

      {open.length > 0 ? (
        <Section
          id="take"
          title={
            booked.length || applied.length
              ? "More shifts you can take"
              : job.fill_mode === "auto"
                ? "Take this work"
                : "Apply for this work"
          }
        >
          <p className="text-sm text-muted-foreground">
            {FILL_MODES_FOR_WORKERS[job.fill_mode]}
          </p>
          <TakeShiftsForm
            jobId={id}
            mode={job.fill_mode}
            note={note}
            urgent={urgent}
            shifts={open.map((shift) => ({
              id: shift.shift_id,
              day: formatDayShort(shift.starts_at, siteZone),
              detail: shiftDetail(shift, siteZone),
            }))}
          />
        </Section>
      ) : null}

      {job.booked ? null : (
        <Section id="where" title="Where">
          <p className="flex items-center gap-1">
            <MapPin className="size-4 shrink-0" aria-hidden />
            {job.suburb}
            {distance ? `, ${distance}` : ""}
          </p>
          <p className="text-sm text-muted-foreground">
            You&apos;ll see the full address and who to report to once
            you&apos;re booked.
          </p>
        </Section>
      )}

      <Section id="pay" title="Pay">
        <p>
          {hourly
            ? `${formatCents(hourly)} an hour, casual loading included.`
            : "Pay to be confirmed."}
        </p>
        <p className="text-sm text-muted-foreground">
          The amounts for each shift include weekend, night and overtime rates
          where they apply. They&apos;re before tax.
        </p>
      </Section>

      <Section id="safety" title="Safety">
        {job.no_known_hazards ? (
          <p className="text-sm">The business knows of no hazards on site.</p>
        ) : (
          <List items={job.hazards} empty="No hazards listed." />
        )}
        <Notes label="Controls in place" text={job.hazard_controls} />
        <Notes label="More about the hazards" text={job.hazard_notes} />
        <Notes label="Induction" text={job.induction} />
      </Section>

      <Section id="ppe" title="PPE">
        <List items={job.ppe} empty="No PPE listed." />
        {job.ppe.length > 0 ? (
          <p className="text-sm">
            {PPE_SUPPLIERS_FOR_WORKERS[job.ppe_supplied_by]}
          </p>
        ) : null}
        <Notes label="Notes" text={job.ppe_notes} />
      </Section>

      <Section id="needs" title="What you need">
        <List
          items={[
            ...job.tickets,
            ...(job.police_check_required ? ["A current police check"] : []),
          ]}
          empty="No tickets needed."
        />
        <Notes label="Instructions" text={job.instructions} />
      </Section>
    </div>
  );
}
