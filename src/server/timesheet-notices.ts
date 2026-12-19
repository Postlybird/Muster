import "server-only";

import { createHash } from "node:crypto";

import type { CostRules, ShiftCost } from "@/domain/pay";
import { shortRestPayCents } from "@/domain/rates";
import type { BookedSpan } from "@/domain/rest";
import {
  formatCents,
  formatDateTime,
  formatDayShort,
  formatTime,
  zoneNote,
  zoneOf,
} from "@/lib/format";
import { shiftSummary } from "@/lib/job-format";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Underpaid, WorkerShortRest } from "@/lib/timesheet-costing";
import { hoursLabel, workerName } from "@/lib/timesheet-format";

import {
  jobContacts,
  notify,
  notifyAdmins,
  notifyJobContact,
} from "./notifications";
import { getAllSettings } from "./settings";

/**
 * Messages about timesheets (brief §4.6) to the worker and the business,
 * whoever looks after the job there now (`jobContacts()`;
 * src/config/notifications.ts has their words). These look up who to tell
 * with the service-role key.
 */

async function loadTimesheets(ids: readonly string[]) {
  if (ids.length === 0) return [];
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("timesheets")
    .select(
      "id, start_at, finish_at, break_minutes, recorded_finish, approve_by, status, business_note, worker_note, resolution, workers(profile_id, preferred_name, legal_first_name, legal_last_name), jobs(posted_by, business_id, categories(name), sites(name, state), businesses(trading_name, legal_name)), assignments(shifts(starts_at))",
    )
    .in("id", [...ids]);
  if (error) throw new Error(`Couldn't load timesheets: ${error.message}`);
  return (data ?? []).map((row) => {
    // Times in messages are the site's local time.
    const timeZone = zoneOf(row.jobs?.sites?.state);
    return {
      ...row,
      timeZone,
      name: row.workers ? workerName(row.workers) : "A worker",
      profileId: row.workers?.profile_id ?? null,
      contact: row.jobs
        ? { postedBy: row.jobs.posted_by, businessId: row.jobs.business_id }
        : null,
      site: row.jobs?.sites?.name ?? "the site",
      business:
        row.jobs?.businesses?.trading_name ??
        row.jobs?.businesses?.legal_name ??
        "The business",
      day: formatDayShort(
        row.assignments?.shifts?.starts_at ?? row.start_at,
        timeZone,
      ),
    };
  });
}

type Loaded = Awaited<ReturnType<typeof loadTimesheets>>[number];

/**
 * Groups timesheets by who looks after each one's job now (`jobContacts()`),
 * and lists those whose business's team couldn't be looked up.
 */
async function byContact(rows: readonly Loaded[]) {
  const looked = new Map<string, Promise<string[] | null>>();
  const groups = new Map<string, Loaded[]>();
  const unknown: Loaded[] = [];
  for (const row of rows) {
    if (!row.contact) continue;
    const job = `${row.contact.businessId}/${row.contact.postedBy}`;
    if (!looked.has(job)) looked.set(job, jobContacts(row.contact));
    const people = await looked.get(job);
    if (!people) unknown.push(row);
    for (const person of people ?? []) {
      groups.set(person, [...(groups.get(person) ?? []), row]);
    }
  }
  return { groups, unknown };
}

/** The same for the same timesheets, in any order. */
function sheetsKey(sheets: readonly Loaded[]): string {
  return createHash("sha256")
    .update(
      sheets
        .map((sheet) => sheet.id)
        .sort()
        .join(","),
    )
    .digest("hex")
    .slice(0, 32);
}

function line(row: Loaded): string {
  const noClockOut =
    row.recorded_finish === null && row.status === "submitted"
      ? " (no clock-out, so the rostered finish)"
      : "";
  return `- ${row.name}, ${row.day} at ${row.site}: ${hoursLabel(row, row.timeZone)}${noClockOut}`;
}

/**
 * Tells the business that hours are ready to approve, one message per
 * person for everything new. Each timesheet is claimed first, so two runs
 * at once never send the same one twice. One whose message couldn't be
 * saved, or whose business's team couldn't be looked up, is put back for
 * the next run, and each message's key comes from its person and
 * timesheets, so trying again tells only whoever wasn't told (Codex's
 * review of the follow-up, 74). Says how many were told.
 */
export async function notifyTimesheetsReady(): Promise<number> {
  const admin = createAdminClient();
  const claimedAt = new Date().toISOString();
  const { data, error } = await admin
    .from("timesheets")
    .update({ business_notified_at: claimedAt })
    .eq("status", "submitted")
    .is("business_notified_at", null)
    .select("id");
  if (error) throw new Error(`Couldn't claim timesheets: ${error.message}`);
  const ids = (data ?? []).map((row) => row.id);
  const untold = new Set<string>();
  try {
    const { groups, unknown } = await byContact(await loadTimesheets(ids));
    for (const row of unknown) untold.add(row.id);
    for (const [person, sheets] of groups) {
      const first = sheets[0]!;
      // The earliest deadline, at its own site.
      const soonest = [...sheets].sort((a, b) =>
        a.approve_by.localeCompare(b.approve_by),
      )[0]!;
      const saved = await notify(
        "timesheets_ready",
        person,
        {
          summary:
            sheets.length === 1
              ? `${first.name} at ${first.site}`
              : `${sheets.length} timesheets`,
          hours: sheets.map(line).join("\n"),
          deadline: formatDateTime(soonest.approve_by, soonest.timeZone),
        },
        {
          url: "/business/timesheets",
          dedupeKey: `timesheets_ready:${person}:${sheetsKey(sheets)}`,
          businessId: first.contact?.businessId,
        },
      );
      if (!saved) for (const sheet of sheets) untold.add(sheet.id);
    }
  } catch (error) {
    for (const id of ids) untold.add(id);
    throw error;
  } finally {
    await putBack(admin, [...untold], claimedAt);
  }
  return ids.length - untold.size;
}

/** Timesheets nobody was told about, for the next run to tell. */
async function putBack(
  admin: ReturnType<typeof createAdminClient>,
  ids: readonly string[],
  claimedAt: string,
) {
  if (ids.length === 0) return;
  const { error } = await admin
    .from("timesheets")
    .update({ business_notified_at: null })
    .in("id", [...ids])
    .eq("business_notified_at", claimedAt);
  if (error) {
    console.error("Couldn't put back hours nobody was told about", error);
  }
}

/** Tells the business about hours approved automatically. */
export async function notifyAutoApproved(ids: readonly string[]) {
  const rows = await loadTimesheets(ids);
  if (rows.length === 0) return;
  const settings = await getAllSettings();
  for (const [person, sheets] of (await byContact(rows)).groups) {
    await notify(
      "timesheets_auto_approved",
      person,
      {
        summary:
          sheets.length === 1
            ? `${sheets[0]!.name}'s hours`
            : `${sheets.length} timesheets`,
        window: String(settings.auto_approve_hours),
        hours: sheets.map(line).join("\n"),
      },
      {
        url: "/business/timesheets",
        businessId: sheets[0]!.contact?.businessId,
      },
    );
  }
}

/** Tells the worker the business changed or entered their hours. */
export async function notifyHoursChanged(timesheetId: string) {
  const [row] = await loadTimesheets([timesheetId]);
  if (!row?.profileId) return;
  await notify(
    "hours_changed",
    row.profileId,
    {
      business: row.business,
      day: row.day,
      site: row.site,
      hours: hoursLabel(row, row.timeZone),
      note: row.business_note ? `"${row.business_note}"` : "",
    },
    { url: `/worker/timesheets/${row.id}` },
  );
}

/** Tells the worker the business queried their hours. */
export async function notifyHoursQueried(timesheetId: string) {
  const [row] = await loadTimesheets([timesheetId]);
  if (!row?.profileId) return;
  await notify(
    "hours_queried",
    row.profileId,
    { business: row.business, day: row.day, site: row.site },
    { url: `/worker/timesheets/${row.id}` },
  );
}

/** Tells the business the worker queried approved hours. */
export async function notifyWorkerQueried(timesheetId: string) {
  const [row] = await loadTimesheets([timesheetId]);
  if (!row?.contact) return;
  await notifyJobContact(
    "worker_queried_hours",
    row.contact,
    {
      worker: row.name,
      day: row.day,
      site: row.site,
      hours: hoursLabel(row, row.timeZone),
      note: row.worker_note ?? "",
    },
    { url: `/business/timesheets/${row.id}` },
  );
}

/**
 * Tells both sides how our team settled a query, and says who couldn't be
 * told, as their message couldn't be saved, for our team to tell them
 * (Codex focused re-check).
 */
export async function notifyResolved(
  timesheetId: string,
): Promise<("worker" | "business")[]> {
  const [row] = await loadTimesheets([timesheetId]).catch((error) => {
    console.error(`Couldn't tell anyone about ${timesheetId}`, error);
    return [];
  });
  if (!row) return ["worker", "business"];
  const outcome =
    row.status === "rejected"
      ? "the hours won't be paid or charged"
      : `the hours are ${hoursLabel(row, row.timeZone)}`;
  const untold: ("worker" | "business")[] = [];
  const toldWorker =
    row.profileId !== null &&
    (await notify(
      "query_settled_worker",
      row.profileId,
      {
        day: row.day,
        site: row.site,
        outcome,
        resolution: row.resolution ?? "",
      },
      { url: `/worker/timesheets/${row.id}` },
    ));
  if (!toldWorker) untold.push("worker");
  const toldBusiness =
    row.contact !== null &&
    (await notifyJobContact(
      "query_settled_business",
      row.contact,
      {
        worker: row.name,
        day: row.day,
        site: row.site,
        outcome,
        resolution: row.resolution ?? "",
      },
      { url: `/business/timesheets/${row.id}` },
    ));
  if (!toldBusiness) untold.push("business");
  return untold;
}

/** "8.5 hours" */
function hoursText(minutes: number): string {
  return `${Math.round(Math.max(0, minutes) / 6) / 10} hours`;
}

/**
 * Tells our team when hours worked left a worker less than the rest between
 * shifts (owner, 16/12/2026), say because a shift ran late, and what their
 * later shift is paid: costing pays it at least the card's short rest rate,
 * which Shifta covers. A matter in the queues once for each later booking,
 * so costing the hours again doesn't raise it twice.
 */
export async function flagShortRests(
  found: readonly WorkerShortRest[],
  restHours: number,
) {
  if (found.length === 0) return;
  const admin = createAdminClient();
  const { data: flagged, error } = await admin
    .from("admin_flags")
    .select("assignment_id")
    .eq("kind", "short_rest")
    .in(
      "assignment_id",
      found.map((rest) => rest.later.assignmentId),
    );
  if (error) throw new Error(`Couldn't check short rests: ${error.message}`);
  const raised = new Set((flagged ?? []).map((flag) => flag.assignment_id));
  const fresh = found.filter((rest) => !raised.has(rest.later.assignmentId));
  if (fresh.length === 0) return;

  const { data: bookings, error: loadError } = await admin
    .from("assignments")
    .select(
      "id, workers(preferred_name, legal_first_name, legal_last_name), shifts(jobs(business_id, categories(name), sites(state), businesses(trading_name, legal_name))), assignment_rates(cost_rules), timesheets(pay_run_lines(id), timesheet_costs(cost))",
    )
    .in(
      "id",
      fresh.flatMap((rest) => [
        rest.earlier.assignmentId,
        rest.later.assignmentId,
      ]),
    );
  if (loadError) {
    throw new Error(`Couldn't load short rests: ${loadError.message}`);
  }
  const byId = new Map(
    (bookings ?? []).map((booking) => [booking.id, booking]),
  );
  // Our team works across states, so they're told which time it is.
  const describe = (span: BookedSpan) => {
    const job = byId.get(span.assignmentId)?.shifts?.jobs;
    const timeZone = zoneOf(job?.sites?.state);
    const business =
      job?.businesses?.trading_name ?? job?.businesses?.legal_name;
    const times = shiftSummary(
      [
        {
          starts_at: span.start.toISOString(),
          ends_at: span.end.toISOString(),
        },
      ],
      timeZone,
    );
    return `${job?.categories?.name ?? "Work"}${business ? ` with ${business}` : ""}, ${times}${zoneNote(timeZone)}`;
  };

  // What the later shift is paid for it, or was if it's been paid.
  const paidFor = (rest: WorkerShortRest, worker: string) => {
    const later = byId.get(rest.later.assignmentId);
    const card = (later?.assignment_rates?.cost_rules as CostRules | undefined)
      ?.card;
    const rate = card ? shortRestPayCents(card) : null;
    if (rate === null) {
      return "The award for the later shift's work pays nothing extra for it.";
    }
    const atRate = `at least ${formatCents(rate)} an hour, the short rest rate, for the whole shift`;
    const sheet = later?.timesheets;
    if (!sheet) {
      const from = new Date(rest.earlier.end.getTime() + restHours * 3_600_000);
      const timeZone = zoneOf(later?.shifts?.jobs?.sites?.state);
      return `If they start the later shift before ${formatTime(from, timeZone)}${zoneNote(timeZone)}, it's paid ${atRate}: Shifta covers the difference, and the business is charged as usual.`;
    }
    const cost = sheet.timesheet_costs?.cost as ShiftCost | undefined;
    if (sheet.pay_run_lines && !cost?.shortRest) {
      return `The later shift was paid before this was found: check it was paid ${atRate}, and pay ${worker} any difference.`;
    }
    return `The later shift is paid ${atRate}: Shifta covers the difference, and the business is charged as usual.`;
  };

  for (const rest of fresh) {
    const later = byId.get(rest.later.assignmentId);
    const worker = later?.workers ? workerName(later.workers) : "A worker";
    const values = {
      worker,
      off: hoursText(rest.minutesOff),
      rest: hoursText(restHours * 60),
      earlier: describe(rest.earlier),
      later: describe(rest.later),
      paid: paidFor(rest, worker),
    };
    const { data: flag, error: flagError } = await admin
      .from("admin_flags")
      .insert({
        kind: "short_rest",
        worker_id: rest.workerId,
        business_id: later?.shifts?.jobs?.business_id ?? null,
        assignment_id: rest.later.assignmentId,
        summary: `${values.off} off between ${values.earlier} and ${values.later}: less than the ${values.rest} between shifts. ${values.paid}`,
      })
      .select("id")
      .single();
    if (flagError) {
      throw new Error(`Couldn't raise a short rest: ${flagError.message}`);
    }
    await notifyAdmins("admin_short_rest", values, {
      url: `/admin/queues/${flag.id}`,
      dedupeKey: `admin_short_rest:${rest.later.assignmentId}`,
    });
  }
}

/**
 * Tells our team when hours changed after a worker's shift was paid, so
 * they're owed more for it (Codex focused re-check). Costing has raised a
 * matter already, which is the record, so a failure here is only logged.
 */
export async function notifyUnderpaid(found: readonly Underpaid[]) {
  if (found.length === 0) return;
  try {
    const { data, error } = await createAdminClient()
      .from("timesheets")
      .select(
        "id, start_at, finish_at, workers(preferred_name, legal_first_name, legal_last_name), jobs(categories(name), sites(state), businesses(trading_name, legal_name))",
      )
      .in(
        "id",
        found.map((item) => item.timesheetId),
      );
    if (error) throw new Error(error.message);
    const byId = new Map((data ?? []).map((row) => [row.id, row]));
    for (const item of found) {
      const row = byId.get(item.timesheetId);
      const job = row?.jobs;
      const timeZone = zoneOf(job?.sites?.state);
      const business =
        job?.businesses?.trading_name ?? job?.businesses?.legal_name;
      const times = row
        ? shiftSummary(
            [{ starts_at: row.start_at, ends_at: row.finish_at }],
            timeZone,
          )
        : "";
      await notifyAdmins(
        "admin_underpaid",
        {
          worker: row?.workers ? workerName(row.workers) : "A worker",
          shift: `${job?.categories?.name ?? "Work"}${business ? ` with ${business}` : ""}, ${times}${zoneNote(timeZone)}`,
          owed: formatCents(item.payCents),
        },
        {
          url: `/admin/queues/${item.flagId}`,
          dedupeKey: `admin_underpaid:${item.flagId}:${item.payCents}`,
        },
      );
    }
  } catch (error) {
    console.error("Couldn't tell our team about paid hours owed more", error);
  }
}
