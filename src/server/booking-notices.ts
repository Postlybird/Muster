import "server-only";

import {
  asSentence,
  dateKeyIn,
  formatDayShort,
  formatTime,
  zoneNote,
  zoneOf,
} from "@/lib/format";
import { shiftSummary, workersLabel } from "@/lib/job-format";
import { createAdminClient } from "@/lib/supabase/admin";
import { workerName } from "@/lib/timesheet-format";

import { notify, notifyAdmins, notifyJobContact } from "./notifications";
import { getAllSettings } from "./settings";

/**
 * Messages about bookings (src/config/notifications.ts has their words).
 * These look up who to tell with the service-role key.
 */

const DAY = 86_400_000;

async function jobFacts(jobId: string) {
  const admin = createAdminClient();
  const { data } = await admin
    .from("jobs")
    .select(
      "id, posted_by, business_id, first_applicant_emailed_at, filled_emailed_at, categories(name), sites(name, suburb, state), businesses(trading_name, legal_name), shifts(id, starts_at, ends_at, status)",
    )
    .eq("id", jobId)
    .maybeSingle();
  if (!data) return null;
  return {
    /** Who to tell at the business: notifyJobContact() takes it. */
    contact: { postedBy: data.posted_by, businessId: data.business_id },
    businessId: data.business_id,
    category: data.categories?.name ?? "Work",
    site: data.sites?.name ?? "your site",
    suburb: data.sites?.suburb ?? "",
    /** Times in messages are the site's local time. */
    timeZone: zoneOf(data.sites?.state),
    business:
      data.businesses?.trading_name ?? data.businesses?.legal_name ?? "",
    shifts: data.shifts,
    /** The once-only messages about it that have been saved to go. */
    told: {
      first_applicant_emailed_at: !!data.first_applicant_emailed_at,
      filled_emailed_at: !!data.filled_emailed_at,
    },
  };
}

/** Starts within a day: worth sending even in quiet hours. */
function soon(shifts: readonly { starts_at: string }[]): boolean {
  return shifts.some((s) => Date.parse(s.starts_at) - Date.now() < DAY);
}

/** "Priya P.", as businesses see workers before they've met. */
function shortName(worker: {
  preferred_name: string | null;
  legal_first_name: string | null;
  legal_last_name: string | null;
}): string {
  return `${worker.preferred_name ?? worker.legal_first_name ?? "A worker"} ${worker.legal_last_name?.[0] ?? ""}.`;
}

/** Tells a worker the business picked them, with a link to the address. */
export async function notifyBooked(
  workerId: string,
  jobId: string,
  shiftIds: readonly string[],
) {
  const admin = createAdminClient();
  const [{ data: worker }, job] = await Promise.all([
    admin.from("workers").select("profile_id").eq("id", workerId).single(),
    jobFacts(jobId),
  ]);
  if (!worker || !job) return;
  const booked = job.shifts.filter((s) => shiftIds.includes(s.id));
  if (booked.length === 0) return;
  await notify(
    "booked",
    worker.profile_id,
    {
      work: job.category,
      business: job.business,
      suburb: job.suburb,
      shifts: shiftSummary(booked, job.timeZone),
    },
    {
      url: `/worker/shifts/${jobId}`,
      urgent: soon(booked),
      shiftIds: booked.map((shift) => shift.id),
    },
  );
}

/**
 * When a worker whose visa limits their hours is booked, puts a "Visa work
 * limit" matter in the queues and emails admins, so someone checks the
 * booking keeps them within it (brief §4.4: flagged, not worked out, in v1).
 */
export async function flagWorkLimit(
  workerId: string,
  jobId: string,
  shiftIds: readonly string[],
) {
  if (shiftIds.length === 0) return;
  const admin = createAdminClient();
  const { data: worker } = await admin
    .from("workers")
    .select(
      "preferred_name, legal_first_name, legal_last_name, work_rights(work_limit_flag)",
    )
    .eq("id", workerId)
    .single();
  if (!worker?.work_rights?.work_limit_flag) return;
  const job = await jobFacts(jobId);
  if (!job) return;
  const booked = job.shifts
    .filter((s) => shiftIds.includes(s.id))
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  if (booked.length === 0) return;
  const { data: first } = await admin
    .from("assignments")
    .select("id")
    .eq("shift_id", booked[0]!.id)
    .eq("worker_id", workerId)
    .eq("status", "confirmed")
    .maybeSingle();
  // Our team works across states, so they're told which time it is.
  const when = `${shiftSummary(booked, job.timeZone)}${zoneNote(job.timeZone)}`;
  const { data: flag } = await admin
    .from("admin_flags")
    .insert({
      kind: "work_limit",
      worker_id: workerId,
      business_id: job.businessId,
      assignment_id: first?.id ?? null,
      summary: `Booked for ${job.category} with ${job.business}: ${when}. Their visa limits their hours, so check this keeps them within it.`,
    })
    .select("id")
    .single();
  await notifyAdmins(
    "admin_work_limit",
    {
      worker: workerName(worker),
      work: job.category,
      business: job.business,
      when,
    },
    {
      url: flag ? `/admin/queues/${flag.id}` : `/admin/workers/${workerId}`,
      // Straight away if it starts within a day, so there's time to act.
      urgent: soon(booked),
    },
  );
}

type OnceOnly = "first_applicant_emailed_at" | "filled_emailed_at";

/**
 * Marks a once-only message about a job as told, once it's saved (Codex
 * review). It's saved with a key first, so two people applying or
 * accepting at once make one message; one that couldn't be saved is left
 * unmarked, and the five-minute job, or the next person's application or
 * booking, tries again (Codex re-check).
 */
async function markTold(jobId: string, column: OnceOnly) {
  const told = new Date().toISOString();
  const { error } = await createAdminClient()
    .from("jobs")
    .update(
      column === "filled_emailed_at"
        ? { filled_emailed_at: told }
        : { first_applicant_emailed_at: told },
    )
    .eq("id", jobId)
    .is(column, null);
  // Unmarked, it's asked for again, and its key stops a second copy.
  if (error) console.error(`Couldn't mark job ${jobId} told`, error);
}

/** Tells the business when a job's first worker applies. */
export async function notifyFirstApplicant(jobId: string) {
  const job = await jobFacts(jobId);
  if (!job || job.told.first_applicant_emailed_at) return;
  const saved = await notifyJobContact(
    "first_applicant",
    job.contact,
    {
      work: job.category,
      site: job.site,
      shifts: shiftSummary(job.shifts, job.timeZone),
    },
    {
      url: `/business/jobs/${jobId}`,
      dedupeKey: `first_applicant:${jobId}`,
      // Withdrawn if nobody's still applied when it's due (Codex re-check).
      shiftIds: job.shifts.map((shift) => shift.id),
    },
  );
  if (saved) await markTold(jobId, "first_applicant_emailed_at");
}

/** Tells the business once every shift of a "First in" job is booked. */
export async function notifyIfFilled(jobId: string) {
  const job = await jobFacts(jobId);
  if (!job || job.told.filled_emailed_at) return;
  if (job.shifts.some((s) => s.status === "open")) return;
  // It starts with the first booked shift still to come (Codex re-check).
  const first = job.shifts
    .filter(
      (s) => s.status === "filled" && Date.parse(s.starts_at) > Date.now(),
    )
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
  if (!first) return;
  const saved = await notifyJobContact(
    "job_filled",
    job.contact,
    {
      work: job.category,
      site: job.site,
      start: `${formatDayShort(first.starts_at, job.timeZone)} at ${formatTime(first.starts_at, job.timeZone)}`,
    },
    {
      url: `/business/jobs/${jobId}`,
      dedupeKey: `job_filled:${jobId}`,
      // Withdrawn if a shift reopens, or that one won't go ahead, before
      // it's sent.
      shiftIds: [first.id],
    },
  );
  if (saved) await markTold(jobId, "filled_emailed_at");
}

/**
 * Sends the first-applicant and all-booked emails that are due but
 * couldn't be saved when the worker applied or accepted, as nobody else
 * may apply or accept to ask again (Codex re-check). The five-minute job
 * calls it; `job_emails_due()` says which, while the job has shifts to come.
 */
export async function sendMissedJobEmails(): Promise<number> {
  const { data, error } = await createAdminClient().rpc("job_emails_due");
  if (error) throw new Error(`Couldn't find the emails due: ${error.message}`);
  for (const { job_id: jobId, kind } of data ?? []) {
    if (kind === "first_applicant") await notifyFirstApplicant(jobId);
    else await notifyIfFilled(jobId);
  }
  return (data ?? []).length;
}

/** Tells the business that a booked worker can't make it. */
export async function notifyWorkerCancelled(
  jobId: string,
  workerId: string,
  shiftIds: readonly string[],
) {
  const admin = createAdminClient();
  const [job, { data: worker }] = await Promise.all([
    jobFacts(jobId),
    admin
      .from("workers")
      .select("preferred_name, legal_first_name, legal_last_name")
      .eq("id", workerId)
      .single(),
  ]);
  if (!job || !worker) return;
  const shifts = job.shifts.filter((s) => shiftIds.includes(s.id));
  if (shifts.length === 0) return;
  await notifyJobContact(
    "worker_cancelled",
    job.contact,
    {
      worker: shortName(worker),
      work: job.category,
      site: job.site,
      shifts: shiftSummary(shifts, job.timeZone),
    },
    { url: `/business/jobs/${jobId}`, urgent: soon(shifts) },
  );
}

/**
 * At a clock-out that leaves a worker less than the rest between shifts
 * before their next booked shift (owner, 16/12/2026), tells them and that
 * shift's business what start gives them their rest. If they start sooner,
 * costing pays that shift at the card's short rest rate. The clock-out is
 * saved by then, so a failed lookup is only logged.
 */
export async function notifyShortRest(assignmentId: string) {
  const { rest_between_shifts_hours: restHours } = await getAllSettings();
  if (!(restHours > 0)) return;
  const admin = createAdminClient();
  const { data: sheet, error } = await admin
    .from("timesheets")
    .select(
      "finish_at, worker_id, workers(profile_id, preferred_name, legal_first_name, legal_last_name)",
    )
    .eq("assignment_id", assignmentId)
    .maybeSingle();
  if (error) console.error(`Couldn't check the rest: ${error.message}`);
  if (!sheet?.workers) return;
  const rested = new Date(Date.parse(sheet.finish_at) + restHours * 3_600_000);
  const { data: next, error: nextError } = await admin
    .from("assignments")
    .select(
      "id, shift_id, shifts!inner(starts_at, ends_at, job_id, jobs(posted_by, business_id, categories(name), sites(name, state), businesses(trading_name, legal_name)))",
    )
    .eq("worker_id", sheet.worker_id)
    .eq("status", "confirmed")
    .gt("shifts.starts_at", sheet.finish_at)
    .lt("shifts.starts_at", rested.toISOString());
  if (nextError) console.error(`Couldn't check the rest: ${nextError.message}`);
  const booking = (next ?? []).sort((a, b) =>
    a.shifts.starts_at.localeCompare(b.shifts.starts_at),
  )[0];
  const job = booking?.shifts.jobs;
  if (!booking || !job) return;
  const shift = booking.shifts;
  const timeZone = zoneOf(job.sites?.state);
  const from =
    dateKeyIn(rested, timeZone) === dateKeyIn(shift.starts_at, timeZone)
      ? formatTime(rested, timeZone)
      : `${formatDayShort(rested, timeZone)}, ${formatTime(rested, timeZone)}`;
  const common = {
    shift: shiftSummary([shift], timeZone),
    rest: `${restHours} hours`,
    from,
  };
  await notify(
    "short_rest_worker",
    sheet.workers.profile_id,
    {
      ...common,
      work: job.categories?.name ?? "Work",
      business:
        job.businesses?.trading_name ?? job.businesses?.legal_name ?? "",
    },
    {
      url: `/worker/shifts/${shift.job_id}`,
      urgent: true,
      shiftIds: [booking.shift_id],
      dedupeKey: `short_rest_worker:${booking.id}`,
    },
  );
  await notifyJobContact(
    "short_rest_business",
    { postedBy: job.posted_by, businessId: job.business_id },
    {
      ...common,
      worker: shortName(sheet.workers),
      site: job.sites?.name ?? "your site",
    },
    {
      url: `/business/jobs/${shift.job_id}`,
      urgent: true,
      dedupeKey: `short_rest_business:${booking.id}`,
    },
  );
}

/**
 * Tells booked workers the business cancelled their shifts, and why, as the
 * business is told when cancelling (Codex focused re-check). The reason is
 * the business's own words, so it stays off phone screens and the shift's
 * page shows it.
 */
export async function notifyShiftsCancelled(
  jobId: string,
  cancelled: readonly { worker_id: string; shift_id: string }[],
  reason: string,
) {
  if (cancelled.length === 0) return;
  const admin = createAdminClient();
  const [job, { data: workers }] = await Promise.all([
    jobFacts(jobId),
    admin
      .from("workers")
      .select("id, profile_id")
      .in(
        "id",
        cancelled.map((c) => c.worker_id),
      ),
  ]);
  if (!job) return;
  await Promise.all(
    (workers ?? []).map((worker) => {
      const shiftIds = cancelled
        .filter((c) => c.worker_id === worker.id)
        .map((c) => c.shift_id);
      const shifts = job.shifts.filter((s) => shiftIds.includes(s.id));
      if (shifts.length === 0) return null;
      return notify(
        "shifts_cancelled",
        worker.profile_id,
        {
          business: job.business,
          work: job.category,
          suburb: job.suburb,
          shifts: shiftSummary(shifts, job.timeZone),
          reason: asSentence(reason),
        },
        { url: `/worker/shifts/${jobId}` },
      );
    }),
  );
}

/** Tells a worker a no-show was recorded, and if that put their account on hold. */
export async function notifyNoShow(
  workerId: string,
  jobId: string,
  suspended: boolean,
) {
  const admin = createAdminClient();
  const [job, { data: worker }] = await Promise.all([
    jobFacts(jobId),
    admin.from("workers").select("profile_id").eq("id", workerId).single(),
  ]);
  if (!job || !worker) return;
  await notify(suspended ? "no_show_suspended" : "no_show", worker.profile_id, {
    business: job.business,
    work: job.category,
    suburb: job.suburb,
  });
}

/**
 * Tells a worker our team took them off shifts, and why, and the business
 * that we're finding someone else (without the reason, which may be about
 * the worker's papers).
 */
export async function notifyRemovedFromShift(
  jobId: string,
  workerId: string,
  shiftIds: readonly string[],
  reason: string,
) {
  const admin = createAdminClient();
  const [job, { data: worker }] = await Promise.all([
    jobFacts(jobId),
    admin
      .from("workers")
      .select("profile_id, preferred_name, legal_first_name, legal_last_name")
      .eq("id", workerId)
      .single(),
  ]);
  if (!job || !worker) return;
  const shifts = job.shifts.filter((s) => shiftIds.includes(s.id));
  if (shifts.length === 0) return;
  await notify(
    "removed_from_shift",
    worker.profile_id,
    {
      business: job.business,
      work: job.category,
      suburb: job.suburb,
      shifts: shiftSummary(shifts, job.timeZone),
      reason: asSentence(reason),
    },
    { url: `/worker/shifts/${jobId}`, urgent: soon(shifts) },
  );
  await notifyJobContact(
    "worker_removed",
    job.contact,
    {
      worker: shortName(worker),
      work: job.category,
      site: job.site,
      shifts: shiftSummary(shifts, job.timeZone),
    },
    { url: `/business/jobs/${jobId}`, urgent: soon(shifts) },
  );
}

/** Tells a worker a no-show was set aside, so it doesn't count. */
export async function notifyNoShowExcused(workerId: string, jobId: string) {
  const admin = createAdminClient();
  const [job, { data: worker }] = await Promise.all([
    jobFacts(jobId),
    admin.from("workers").select("profile_id").eq("id", workerId).single(),
  ]);
  if (!job || !worker) return;
  await notify("no_show_excused", worker.profile_id, {
    business: job.business,
    work: job.category,
    suburb: job.suburb,
  });
}

/** Tells every admin about a safety report straight away (brief §4.6). */
export async function notifyAdminsSafety(
  jobId: string,
  workerId: string,
  description: string,
) {
  const admin = createAdminClient();
  const [job, { data: worker }] = await Promise.all([
    jobFacts(jobId),
    admin
      .from("workers")
      .select("preferred_name, legal_first_name, legal_last_name")
      .eq("id", workerId)
      .single(),
  ]);
  if (!job) return;
  const name = worker
    ? `${worker.preferred_name ?? worker.legal_first_name ?? "A worker"} ${worker.legal_last_name ?? ""}`.trim()
    : "A worker";
  await notifyAdmins(
    "safety_report",
    {
      worker: name,
      work: job.category,
      site: job.site,
      business: job.business,
      description,
    },
    { url: "/admin/queues" },
  );
}

/**
 * Tells the business that a booked worker hasn't clocked in (plan: 30
 * minutes after the start, a setting).
 */
export async function notifyPossibleNoShow(jobId: string, workerId: string) {
  const admin = createAdminClient();
  const [job, { data: worker }] = await Promise.all([
    jobFacts(jobId),
    admin
      .from("workers")
      .select("preferred_name, legal_first_name, legal_last_name")
      .eq("id", workerId)
      .single(),
  ]);
  if (!job || !worker) return;
  const name =
    `${worker.preferred_name ?? worker.legal_first_name ?? "A worker"} ${worker.legal_last_name ?? ""}`.trim();
  await notifyJobContact(
    "possible_no_show",
    job.contact,
    { worker: name, work: job.category, site: job.site },
    { url: `/business/jobs/${jobId}` },
  );
}

/**
 * Tells the business, and every admin, that the call-out shift the check
 * found still needs someone after the wait (a setting), or 10 minutes
 * before it starts, so our team can ring around. It reads the shift as it
 * is now (Codex targeted re-check): how many it still needs, and once it
 * has started, that workers can't take it. False if not everyone could be
 * told, or the shift has filled or gone since, so the next check looks
 * again (each message goes once).
 */
export async function notifyCalloutUnfilled(
  jobId: string,
  shiftId: string,
  minutes: number,
  reach: number,
): Promise<boolean> {
  const [job, { data: shift, error }] = await Promise.all([
    jobFacts(jobId),
    createAdminClient()
      .from("shifts")
      .select("starts_at, status, headcount, assignments(status)")
      .eq("id", shiftId)
      .eq("job_id", jobId)
      .maybeSingle(),
  ]);
  if (error) console.error(`Couldn't read call-out shift ${shiftId}`, error);
  if (!job || shift?.status !== "open") return false;
  const booked = shift.assignments.filter(
    (assignment) => assignment.status === "confirmed",
  ).length;
  const left = Math.max(shift.headcount - booked, 1);
  const values = {
    work: job.category,
    site: job.site,
    when: `${formatDayShort(shift.starts_at, job.timeZone)} from ${formatTime(shift.starts_at, job.timeZone)}`,
    // "2 workers", or "1 more worker" once someone's booked.
    needed: `${left}${booked > 0 ? " more" : ""} ${left === 1 ? "worker" : "workers"}`,
  };
  const toBusiness = {
    url: `/business/jobs/${jobId}`,
    dedupeKey: `callout_unfilled:${jobId}`,
  };
  const dedupeKey = `admin_callout_unfilled:${jobId}`;
  if (Date.parse(shift.starts_at) <= Date.now()) {
    const business = await notifyJobContact(
      "callout_started_unfilled",
      job.contact,
      values,
      toBusiness,
    );
    const admins = await notifyAdmins(
      "admin_callout_started_unfilled",
      { business: job.business, ...values },
      { url: `/admin/businesses/${job.businessId}`, dedupeKey },
    );
    return business && admins;
  }
  const waited = {
    ...values,
    minutes: String(minutes),
    reach: workersLabel(reach),
  };
  const business = await notifyJobContact(
    "callout_unfilled",
    job.contact,
    waited,
    toBusiness,
  );
  const admins = await notifyAdmins(
    "admin_callout_unfilled",
    { business: job.business, ...waited },
    { url: "/admin/shifts", dedupeKey },
  );
  return business && admins;
}
