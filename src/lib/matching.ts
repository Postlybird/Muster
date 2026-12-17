import type { SupabaseClient } from "@supabase/supabase-js";
import { formatInTimeZone } from "date-fns-tz";

import { isOvernight, normaliseTime } from "@/domain/availability";
import {
  checkEligibility,
  rankScore,
  type IneligibleReason,
  type ShiftFacts,
  type WorkerFacts,
} from "@/domain/eligibility";
import { weekStart, type BookedHours } from "@/domain/overtime";
import {
  hourlyBillCents,
  onCostPctFor,
  STATE_TIME_ZONES,
  type CostRules,
  type StateCode,
} from "@/domain/pay";
import { makePricer, type PricingData } from "@/domain/pricing";
import { hourlyPayCents } from "@/domain/rates";
import { PAYABLE_STATUSES, workedMinutes } from "@/domain/timesheets";

import { bookedHoursOf, loadBookedHours } from "./booked-hours";
import { loadPricingData } from "./pricing";
import { allRows } from "./supabase/all-rows";
import type { Database, Json } from "./supabase/database.types";

/**
 * Matching workers to open shifts (brief §4.4). Loads the facts, applies
 * the rules in src/domain/eligibility.ts, and saves each worker's
 * eligibility and rank, plus what each shift pays. It reads every worker's
 * checks, so it runs with the service-role key: the server wraps it in
 * src/server/matching.ts, and the seed calls it for demo jobs.
 */

type Client = SupabaseClient<Database>;

export type MatchingSettings = PricingData["settings"] & {
  police_check_max_age_months: number;
  rest_between_shifts_hours: number;
};

type ShiftContext = {
  shiftId: string;
  jobId: string;
  businessId: string;
  urgent: boolean;
  postedAt: Date;
  favouritesFirstMinutes: number | null;
  timeZone: string;
  facts: ShiftFacts;
  /** Local weekday (1 = Monday) and minutes after midnight of the start. */
  weekday: number;
  startMinute: number;
  /**
   * Workers take it themselves and the business hasn't opened it to
   * workers on overtime (owner, 02/11/2026): their other shifts are checked.
   */
  overtimeClosed: boolean;
  minutes: number;
  /** The daily overtime limit on the shift's rate card, once it's priced. */
  dailyLimitMinutes: number | null;
};

type Candidate = Omit<WorkerFacts, "bookings" | "bookedHours"> & {
  /** Shifts they're booked on. */
  bookings: { shiftId: string; start: Date; end: Date }[];
  /** Their hours with us around the shifts' weeks, for overtime. */
  bookedHours: BookedHours[];
  profileId: string;
  rating: number | null;
  reliability: number | null;
  urgentOptIn: boolean;
  availableNowUntil: string | null;
  weekly: { weekday: number; start: string; end: string }[];
};

/**
 * A call-out to offer a worker. They're marked told (`notified_at`) only
 * once the message is saved (src/server/matching.ts), so one that couldn't
 * be is offered again by the call-out job (Audit 05).
 */
export type UrgentOffer = {
  profileId: string;
  workerId: string;
  shiftId: string;
};

function minutesOf(time: string): number {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

/**
 * Whether a shift starts inside the worker's weekly availability. Used to
 * decide who's told about urgent work, not who may take it (plan question 3).
 */
export function availableAtStart(
  weekly: Candidate["weekly"],
  weekday: number,
  startMinute: number,
): boolean {
  return weekly.some((window) => {
    const start = minutesOf(window.start);
    const end = minutesOf(window.end);
    if (window.weekday === weekday) {
      return isOvernight(window.start, window.end)
        ? startMinute >= start
        : startMinute >= start && startMinute < end;
    }
    // Yesterday's window running past midnight.
    const yesterday = weekday === 1 ? 7 : weekday - 1;
    return (
      window.weekday === yesterday &&
      isOvernight(window.start, window.end) &&
      startMinute < end
    );
  });
}

/**
 * When a worker can first see a shift (brief §4.3: "offer to my favourites
 * first for X minutes"). Favourites see it when it's posted, and so does
 * everyone when none of the business's favourites can take it. A shift
 * someone has been shown is never hidden again.
 */
export function firstShown({
  postedAt,
  favouritesFirstMinutes,
  favourite,
  favouriteCanTake,
  shownBefore,
}: {
  postedAt: Date;
  favouritesFirstMinutes: number | null;
  favourite: boolean;
  favouriteCanTake: boolean;
  shownBefore: Date | null;
}): Date {
  const from =
    favourite || !favouritesFirstMinutes || !favouriteCanTake
      ? postedAt
      : new Date(postedAt.getTime() + favouritesFirstMinutes * 60_000);
  return shownBefore && shownBefore < from ? shownBefore : from;
}

/** The daily overtime limit on a shift's rate card, if it has one. */
function dailyLimitOf(rules: CostRules | null | undefined): number | null {
  return rules?.card.award?.overtimeAfterMinutes ?? null;
}

/**
 * Workers' hours with us in the weeks of some shifts, for the overtime
 * check (owner, 02/11/2026). Only needed when a shift is closed to workers
 * on overtime.
 */
async function bookedHoursAround(
  client: Client,
  workerIds: string[],
  shifts: ShiftContext[],
): Promise<Map<string, BookedHours[]>> {
  const closed = shifts.filter((shift) => shift.overtimeClosed);
  if (closed.length === 0) return new Map();
  const weeks = closed.map((shift) => weekStart(shift.facts.date)).sort();
  const from = new Date(`${weeks[0]}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 1);
  const to = new Date(`${weeks[weeks.length - 1]}T00:00:00Z`);
  to.setUTCDate(to.getUTCDate() + 8);
  const rows = await loadBookedHours(client, workerIds, from, to);
  return new Map(
    [...rows].map(([workerId, list]) => [workerId, list.map(bookedHoursOf)]),
  );
}

async function loadShifts(
  client: Client,
  filter: { jobId: string } | { categoryIds: string[] },
  now: Date,
): Promise<ShiftContext[]> {
  let query = client
    .from("shifts")
    .select(
      "id, starts_at, ends_at, break_minutes, status, shift_pay(cost_rules), jobs!inner(id, business_id, category_id, level, type, status, posted_at, fill_mode, allow_overtime, favourites_first_minutes, police_check_required, sites(lat, lng, state), job_credentials(credential_type_id))",
    )
    .eq("status", "open")
    .eq("jobs.status", "posted")
    .gt("starts_at", now.toISOString());
  query =
    "jobId" in filter
      ? query.eq("jobs.id", filter.jobId)
      : query.in("jobs.category_id", filter.categoryIds);
  const { data, error } = await query;
  if (error) throw new Error(`Couldn't load shifts: ${error.message}`);
  return (data ?? []).flatMap((shift) => {
    const job = shift.jobs;
    if (!job.sites || !job.category_id) return [];
    const timeZone = STATE_TIME_ZONES[job.sites.state as StateCode];
    const start = new Date(shift.starts_at);
    const end = new Date(shift.ends_at);
    const isoWeekday = Number(formatInTimeZone(start, timeZone, "i"));
    return [
      {
        overtimeClosed: job.fill_mode === "auto" && !job.allow_overtime,
        minutes: workedMinutes({
          start,
          finish: end,
          breakMinutes: shift.break_minutes,
        }),
        dailyLimitMinutes: dailyLimitOf(
          shift.shift_pay?.cost_rules as CostRules | null | undefined,
        ),
        shiftId: shift.id,
        jobId: job.id,
        businessId: job.business_id,
        urgent: job.type === "urgent",
        postedAt: new Date(job.posted_at ?? now),
        favouritesFirstMinutes: job.favourites_first_minutes,
        timeZone,
        weekday: isoWeekday,
        startMinute: minutesOf(formatInTimeZone(start, timeZone, "HH:mm")),
        facts: {
          businessId: job.business_id,
          categoryId: job.category_id,
          level: job.level,
          start,
          end,
          date: formatInTimeZone(start, timeZone, "yyyy-MM-dd"),
          siteLat: Number(job.sites.lat),
          siteLng: Number(job.sites.lng),
          requiredTicketTypeIds: job.job_credentials.map(
            (link) => link.credential_type_id,
          ),
          policeCheckRequired: job.police_check_required,
        },
      },
    ];
  });
}

async function loadCandidates(
  client: Client,
  filter: { categoryIds: string[] } | { workerId: string },
): Promise<Candidate[]> {
  let query = client
    .from("workers")
    .select(
      "id, profile_id, status, home_lat, home_lng, travel_radius_km, rating_avg, reliability_score, urgent_opt_in, available_now_until, worker_categories!inner(category_id, level, years_experience), worker_credentials(credential_type_id, issued_on, expires_on, status, archived_at, credential_types(kind)), work_rights(status, basis, visa_expiry, next_check_due, work_limit_flag), availability_blocks(date), availability_weekly(weekday, start_time, end_time), assignments(shift_id, status, shifts(starts_at, ends_at))",
    )
    .eq("status", "active")
    .is("archived_at", null)
    .eq("assignments.status", "confirmed");
  query =
    "workerId" in filter
      ? query.eq("id", filter.workerId)
      : query.in("worker_categories.category_id", filter.categoryIds);
  const { data, error } = await query;
  if (error) throw new Error(`Couldn't load workers: ${error.message}`);
  return (data ?? []).map((worker) => ({
    id: worker.id,
    profileId: worker.profile_id,
    status: worker.status,
    lat: worker.home_lat === null ? null : Number(worker.home_lat),
    lng: worker.home_lng === null ? null : Number(worker.home_lng),
    travelRadiusKm: worker.travel_radius_km,
    categories: worker.worker_categories.map((c) => ({
      categoryId: c.category_id,
      level: c.level,
      yearsExperience: c.years_experience,
    })),
    credentials: worker.worker_credentials
      .filter((c) => c.status === "verified" && !c.archived_at)
      .map((c) => ({
        typeId: c.credential_type_id,
        kind: c.credential_types?.kind ?? "ticket",
        issuedOn: c.issued_on,
        expiresOn: c.expires_on,
      })),
    rightToWork: worker.work_rights
      ? {
          status: worker.work_rights.status,
          basis: worker.work_rights.basis,
          visaExpiry: worker.work_rights.visa_expiry,
          nextCheckDue: worker.work_rights.next_check_due,
          workLimitFlag: worker.work_rights.work_limit_flag,
        }
      : null,
    blockedDates: worker.availability_blocks.map((block) => block.date),
    bookedHours: [],
    bookings: worker.assignments.flatMap((booking) =>
      booking.shifts
        ? [
            {
              shiftId: booking.shift_id,
              start: new Date(booking.shifts.starts_at),
              end: new Date(booking.shifts.ends_at),
            },
          ]
        : [],
    ),
    rating: worker.rating_avg === null ? null : Number(worker.rating_avg),
    reliability:
      worker.reliability_score === null
        ? null
        : Number(worker.reliability_score),
    urgentOptIn: worker.urgent_opt_in,
    availableNowUntil: worker.available_now_until,
    weekly: worker.availability_weekly.flatMap((window) => {
      const start = normaliseTime(window.start_time);
      const end = normaliseTime(window.end_time);
      return start && end ? [{ weekday: window.weekday, start, end }] : [];
    }),
  }));
}

/**
 * Which matches are being worked out: one job's shifts for every worker, or
 * every shift for one worker. Lookups filter on the narrow side, so their
 * lists of ids stay short.
 */
type Scope = { businessId: string; shiftIds: string[] } | { workerId: string };

/**
 * How many shifts each worker has worked for each business, with the
 * hours approved, keyed "business:worker": the same count as a business's
 * "Worked with you" (brief §4.4's ranking; Audit 04).
 */
async function shiftsWorked(
  client: Client,
  scope: Scope,
): Promise<Map<string, number>> {
  const rows = await allRows("shifts worked", (from, to) => {
    const query = client
      .from("timesheets")
      .select("id, worker_id, jobs!inner(business_id)")
      .in("status", [...PAYABLE_STATUSES])
      .order("id")
      .range(from, to);
    return "workerId" in scope
      ? query.eq("worker_id", scope.workerId)
      : query.eq("jobs.business_id", scope.businessId);
  });
  const counts = new Map<string, number>();
  for (const row of rows) {
    const pair = `${row.jobs.business_id}:${row.worker_id}`;
    counts.set(pair, (counts.get(pair) ?? 0) + 1);
  }
  return counts;
}

/**
 * The matches already saved for the shifts being matched. A job's shifts
 * times its workers soon passes the database's 1,000 rows a request, so
 * this pages; one worker's history grows with every shift posted, so only
 * shifts still to come are read (Audit 04).
 */
async function savedMatches(client: Client, scope: Scope, now: Date) {
  return allRows("matches", (from, to) => {
    const query = client
      .from("shift_matches")
      .select(
        "shift_id, worker_id, notified_at, visible_from, shifts!inner(starts_at)",
      )
      .order("shift_id")
      .order("worker_id")
      .range(from, to);
    return "workerId" in scope
      ? query
          .eq("worker_id", scope.workerId)
          .gt("shifts.starts_at", now.toISOString())
      : query.in("shift_id", scope.shiftIds);
  });
}

/**
 * The shifts each worker has applied for or been booked on, whatever
 * happened since, keyed "shift:worker": they know about those, so they're
 * never offered them as call-outs.
 */
async function shiftsKnown(client: Client, scope: Scope, now: Date) {
  const read = (table: "applications" | "assignments") =>
    allRows(table, (from, to) => {
      const query = client
        .from(table)
        .select("id, shift_id, worker_id, shifts!inner(starts_at)")
        .order("id")
        .range(from, to);
      return "workerId" in scope
        ? query
            .eq("worker_id", scope.workerId)
            .gt("shifts.starts_at", now.toISOString())
        : query.in("shift_id", scope.shiftIds);
    });
  const [applications, assignments] = await Promise.all([
    read("applications"),
    read("assignments"),
  ]);
  return new Set(
    [...applications, ...assignments].map(
      (row) => `${row.shift_id}:${row.worker_id}`,
    ),
  );
}

/**
 * Works out and saves matches for some shifts and workers. Returns the
 * urgent offers to send (brief §5: urgent call-outs reach only workers who
 * opted in), to workers not yet told about the shift.
 */
async function saveMatches(
  client: Client,
  scope: Scope,
  shifts: ShiftContext[],
  candidates: Candidate[],
  settings: MatchingSettings,
  now: Date,
  notify: boolean,
): Promise<UrgentOffer[]> {
  if (shifts.length === 0 || candidates.length === 0) return [];
  const byWorker = "workerId" in scope;
  const favouritesQuery = client
    .from("favourites")
    .select("business_id, worker_id");
  const blocksQuery = client
    .from("blocks")
    .select("business_id, worker_id")
    .is("archived_at", null);
  const [[favourites, blocks], worked, existing, known] = await Promise.all([
    Promise.all(
      byWorker
        ? [
            favouritesQuery.eq("worker_id", scope.workerId),
            blocksQuery.eq("worker_id", scope.workerId),
          ]
        : [
            favouritesQuery.eq("business_id", scope.businessId),
            blocksQuery.eq("business_id", scope.businessId),
          ],
    ),
    shiftsWorked(client, scope),
    savedMatches(client, scope, now),
    notify ? shiftsKnown(client, scope, now) : new Set<string>(),
  ]);
  const failed = favourites.error ?? blocks.error;
  if (failed) throw new Error(`Couldn't load matches: ${failed.message}`);
  const key = (a: string, b: string) => `${a}:${b}`;
  const favourite = new Set(
    (favourites.data ?? []).map((f) => key(f.business_id, f.worker_id)),
  );
  const blockedBy = new Map<string, Set<string>>();
  for (const block of blocks.data ?? []) {
    const set = blockedBy.get(block.business_id) ?? new Set<string>();
    set.add(block.worker_id);
    blockedBy.set(block.business_id, set);
  }
  // When each worker was told about and first shown each shift. Rows saved
  // together share their columns, so when they were first shown is carried
  // over rather than left out (which would clear it). When they were told
  // is never saved here: only once their message is (Audit 05).
  const previous = new Map(
    existing.map((m) => [key(m.shift_id, m.worker_id), m]),
  );

  const rows: Database["public"]["Tables"]["shift_matches"]["Insert"][] = [];
  const urgent: UrgentOffer[] = [];
  for (const shift of shifts) {
    const results = candidates
      .filter((worker) =>
        worker.categories.some((c) => c.categoryId === shift.facts.categoryId),
      )
      .map((worker) => ({
        worker,
        // Being booked on this very shift isn't a clash with it.
        result: checkEligibility(
          {
            ...worker,
            bookings: worker.bookings.filter(
              (booking) => booking.shiftId !== shift.shiftId,
            ),
            bookedHours: worker.bookedHours.filter(
              (booking) => booking.shiftId !== shift.shiftId,
            ),
          },
          shift.overtimeClosed
            ? {
                ...shift.facts,
                overtimeClosed: {
                  minutes: shift.minutes,
                  limits: {
                    dailyMinutes:
                      shift.dailyLimitMinutes ??
                      Math.round(settings.daily_overtime_after_hours * 60),
                    weeklyMinutes: Math.round(
                      (settings.weekly_overtime_after_hours ?? 38) * 60,
                    ),
                  },
                },
              }
            : shift.facts,
          {
            blockedWorkerIds: blockedBy.get(shift.businessId) ?? new Set(),
            policeCheckMaxAgeMonths: settings.police_check_max_age_months,
            restMinutes: Math.round(settings.rest_between_shifts_hours * 60),
          },
        ),
        isFavourite: favourite.has(key(shift.businessId, worker.id)),
      }));
    // Matching one worker can't tell whether a favourite can take the
    // shift, so the favourites' head start stands.
    const favouriteCanTake =
      byWorker || results.some((r) => r.isFavourite && r.result.eligible);
    for (const { worker, result, isFavourite } of results) {
      const before = previous.get(key(shift.shiftId, worker.id));
      const sentAt = before?.notified_at ?? null;
      const visibleFrom = firstShown({
        postedAt: shift.postedAt,
        favouritesFirstMinutes: shift.favouritesFirstMinutes,
        favourite: isFavourite,
        favouriteCanTake,
        shownBefore: before ? new Date(before.visible_from) : null,
      });
      const tellNow =
        notify &&
        result.eligible &&
        shift.urgent &&
        worker.urgentOptIn &&
        visibleFrom <= now &&
        !sentAt &&
        !known.has(key(shift.shiftId, worker.id)) &&
        ((!!worker.availableNowUntil &&
          new Date(worker.availableNowUntil) > now) ||
          availableAtStart(worker.weekly, shift.weekday, shift.startMinute));
      if (tellNow) {
        urgent.push({
          profileId: worker.profileId,
          workerId: worker.id,
          shiftId: shift.shiftId,
        });
      }
      rows.push({
        shift_id: shift.shiftId,
        worker_id: worker.id,
        eligible: result.eligible,
        reasons: result.reasons,
        flags: result.flags,
        distance_km: result.distanceKm,
        rank_score: rankScore({
          favourite: isFavourite,
          shiftsWithBusiness: worked.get(key(shift.businessId, worker.id)) ?? 0,
          rating: worker.rating,
          reliability: worker.reliability,
          distanceKm: result.distanceKm ?? 0,
          yearsExperience:
            worker.categories.find(
              (c) => c.categoryId === shift.facts.categoryId,
            )?.yearsExperience ?? 0,
        }),
        favourite: isFavourite,
        visible_from: visibleFrom.toISOString(),
        computed_at: now.toISOString(),
      });
    }
  }
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await client
      .from("shift_matches")
      .upsert(rows.slice(i, i + 500), { onConflict: "shift_id,worker_id" });
    if (error) throw new Error(`Couldn't save matches: ${error.message}`);
  }
  return urgent;
}

/**
 * What each shift pays one worker and bills the business, saved for offers
 * and copied onto each booking (brief §4.8).
 */
async function saveShiftPay(
  client: Client,
  jobId: string,
  shifts: ShiftContext[],
  settings: MatchingSettings,
): Promise<Map<string, CostRules>> {
  const saved = new Map<string, CostRules>();
  const first = shifts[0];
  if (!first) return saved;
  const { data: job } = await client
    .from("jobs")
    .select("business_id, category_id, level, type, sites(state)")
    .eq("id", jobId)
    .single();
  if (!job?.category_id || !job.sites) return saved;
  const scope = {
    businessId: job.business_id,
    categoryId: job.category_id,
    level: job.level,
    state: job.sites.state as StateCode,
  };
  const data = await loadPricingData(client, scope);
  const pricer = makePricer(scope, { ...data, settings });
  const { data: breaks } = await client
    .from("shifts")
    .select("id, break_minutes")
    .in(
      "id",
      shifts.map((s) => s.shiftId),
    );
  const breakOf = new Map((breaks ?? []).map((b) => [b.id, b.break_minutes]));
  const rows = shifts.flatMap((shift) => {
    const quote = pricer.quote({
      start: shift.facts.start,
      end: shift.facts.end,
      breakMinutes: breakOf.get(shift.shiftId) ?? 0,
      urgent: shift.urgent,
    });
    if (!quote.ok) return [];
    const { rules, cost } = quote;
    saved.set(shift.shiftId, rules);
    return [
      {
        shift_id: shift.shiftId,
        hourly_cents: hourlyPayCents(rules.card, "ordinary"),
        estimate_cents: cost.payCents,
        rate_card_id: quote.card.id,
        bill_rate_rule_id: quote.billRule?.id ?? null,
        cost_rules: rules as unknown as Json,
        bill_hourly_cents: hourlyBillCents(
          rules.card,
          rules.billRule,
          onCostPctFor(rules, "ordinary"),
          "ordinary",
        ),
        estimate_bill_cents: cost.billCents,
        estimate_margin_cents: cost.marginCents,
        computed_at: new Date().toISOString(),
      },
    ];
  });
  if (rows.length > 0) {
    const { error } = await client
      .from("shift_pay")
      .upsert(rows, { onConflict: "shift_id" });
    if (error) throw new Error(`Couldn't save shift pay: ${error.message}`);
  }
  return saved;
}

/** Fills in each candidate's hours with us, for shifts closed to overtime. */
async function withBookedHours(
  client: Client,
  candidates: Candidate[],
  shifts: ShiftContext[],
): Promise<Candidate[]> {
  const hours = await bookedHoursAround(
    client,
    candidates.map((candidate) => candidate.id),
    shifts,
  );
  return candidates.map((candidate) => ({
    ...candidate,
    bookedHours: hours.get(candidate.id) ?? [],
  }));
}

export type MatchOptions = {
  /** Return the urgent offers to send. Off for demo data. */
  notify?: boolean;
  now?: Date;
};

/** Matches every worker who does this type of work to a job's open shifts. */
export async function matchJob(
  client: Client,
  jobId: string,
  settings: MatchingSettings,
  { notify = true, now = new Date() }: MatchOptions = {},
): Promise<UrgentOffer[]> {
  const loaded = await loadShifts(client, { jobId }, now);
  if (loaded.length === 0) return [];
  const priced = await saveShiftPay(client, jobId, loaded, settings);
  // The daily overtime limit comes from the rates the shifts were just priced at.
  const shifts = loaded.map((shift) => ({
    ...shift,
    dailyLimitMinutes:
      dailyLimitOf(priced.get(shift.shiftId)) ?? shift.dailyLimitMinutes,
  }));
  const candidates = await withBookedHours(
    client,
    await loadCandidates(client, {
      categoryIds: [shifts[0]!.facts.categoryId],
    }),
    shifts,
  );
  return saveMatches(
    client,
    {
      businessId: shifts[0]!.businessId,
      shiftIds: shifts.map((s) => s.shiftId),
    },
    shifts,
    candidates,
    settings,
    now,
    notify,
  );
}

/**
 * Withdraws a worker's offers of shifts still to come that they're no
 * longer matched to, e.g. after dropping a type of work.
 */
async function withdrawOffers(
  client: Client,
  workerId: string,
  keep: ReadonlySet<string>,
  reason: IneligibleReason,
  now: Date,
) {
  const { data } = await client
    .from("shift_matches")
    .select("shift_id, shifts!inner(status, starts_at)")
    .eq("worker_id", workerId)
    .eq("eligible", true)
    .eq("shifts.status", "open")
    .gt("shifts.starts_at", now.toISOString());
  const stale = (data ?? [])
    .map((match) => match.shift_id)
    .filter((shiftId) => !keep.has(shiftId));
  if (stale.length === 0) return;
  const { error } = await client
    .from("shift_matches")
    .update({
      eligible: false,
      reasons: [reason],
      computed_at: now.toISOString(),
    })
    .eq("worker_id", workerId)
    .in("shift_id", stale);
  if (error) throw new Error(`Couldn't withdraw offers: ${error.message}`);
}

/** Brings one worker's matches up to date across every open shift. */
export async function matchWorker(
  client: Client,
  workerId: string,
  settings: MatchingSettings,
  { notify = true, now = new Date() }: MatchOptions = {},
): Promise<UrgentOffer[]> {
  const [found] = await loadCandidates(client, { workerId });
  if (!found) {
    // Not active (any more): they shouldn't be offered anything.
    await withdrawOffers(client, workerId, new Set(), "not_active", now);
    return [];
  }
  const shifts = await loadShifts(
    client,
    { categoryIds: found.categories.map((c) => c.categoryId) },
    now,
  );
  const [candidate] = await withBookedHours(client, [found], shifts);
  const offers = await saveMatches(
    client,
    { workerId },
    shifts,
    [candidate!],
    settings,
    now,
    notify,
  );
  await withdrawOffers(
    client,
    workerId,
    new Set(shifts.map((s) => s.shiftId)),
    "no_work_type",
    now,
  );
  return offers;
}
