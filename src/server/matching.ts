import "server-only";

import type { CostRules } from "@/domain/pay";
import { formatCents, formatDayShort, formatTime, zoneOf } from "@/lib/format";
import { matchJob, matchWorker, type UrgentOffer } from "@/lib/matching";
import { createAdminClient } from "@/lib/supabase/admin";
import { allRows } from "@/lib/supabase/all-rows";

import { notify } from "./notifications";
import { getAllSettings } from "./settings";

/**
 * Tells the workers who opted in about urgent call-outs (brief §4.3, §5):
 * one message per worker, for their first offered shift. Each is marked
 * told about the shifts offered only once the message is saved, so one
 * that couldn't be is offered again by the call-out job (Audit 05); the
 * message's key stops a second copy. A shift whose saved price doesn't
 * include the call-out loading isn't offered yet (Codex targeted re-check):
 * matching that read the job before it became a call-out can save the
 * ordinary price after the call-out's, and the five-minute job prices it
 * again and offers it then. Returns how many were told.
 */
async function notifyUrgentOffers(offers: UrgentOffer[]): Promise<number> {
  const byWorker = new Map<string, { profileId: string; shiftIds: string[] }>();
  for (const offer of offers) {
    const worker = byWorker.get(offer.workerId) ?? {
      profileId: offer.profileId,
      shiftIds: [],
    };
    worker.shiftIds.push(offer.shiftId);
    byWorker.set(offer.workerId, worker);
  }
  if (byWorker.size === 0) return 0;
  const admin = createAdminClient();
  const { data: shifts } = await admin
    .from("shifts")
    .select(
      "id, job_id, starts_at, jobs(fill_mode, categories(name), sites(suburb, state)), shift_pay(estimate_cents, cost_rules)",
    )
    .in("id", [...new Set([...byWorker.values()].map((w) => w.shiftIds[0]!))]);
  const told = await Promise.all(
    [...byWorker].map(async ([workerId, { profileId, shiftIds }]) => {
      const shift = shifts?.find((s) => s.id === shiftIds[0]);
      const rules = shift?.shift_pay?.cost_rules as
        CostRules | null | undefined;
      if (!shift || !rules?.urgent) return false;
      const timeZone = zoneOf(shift.jobs?.sites?.state);
      const saved = await notify(
        "urgent_offer",
        profileId,
        {
          work: shift.jobs?.categories?.name ?? "a shift",
          suburb: shift.jobs?.sites?.suburb ?? "your area",
          when: `${formatDayShort(shift.starts_at, timeZone)} from ${formatTime(shift.starts_at, timeZone)}`,
          pay: shift.shift_pay?.estimate_cents
            ? `About ${formatCents(shift.shift_pay.estimate_cents)} with the call-out rate.`
            : "",
          how:
            shift.jobs?.fill_mode === "auto" ? "First in gets it" : "Apply now",
        },
        {
          url: `/worker/shifts/${shift.job_id}`,
          dedupeKey: `urgent_offer:${shift.id}:${profileId}`,
          shiftIds: [shift.id],
        },
      );
      if (!saved) return false;
      const { error } = await admin
        .from("shift_matches")
        .update({ notified_at: new Date().toISOString() })
        .eq("worker_id", workerId)
        .in("shift_id", shiftIds)
        .is("notified_at", null);
      if (error) {
        console.error(`Couldn't mark worker ${workerId} told`, error);
      }
      return true;
    }),
  );
  return told.filter(Boolean).length;
}

/**
 * Matches workers to a job that's just been posted, and texts urgent
 * call-outs. A failure is logged, never shown: the job is posted either way.
 */
export async function matchPostedJob(jobId: string) {
  try {
    const offers = await matchJob(
      createAdminClient(),
      jobId,
      await getAllSettings(),
    );
    await notifyUrgentOffers(offers);
  } catch (error) {
    console.error("Couldn't match workers to a job", error);
  }
}

/**
 * Matches each open call-out again and offers it to the workers who could
 * take it and haven't been told (Audit 05): anyone whose offer couldn't be
 * saved, and anyone free and qualified since, like a worker who has just
 * said they're available now. The call-out job runs it every five minutes.
 * Returns how many workers were told.
 */
export async function offerOpenCallouts(now = new Date()): Promise<number> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("jobs")
    .select("id, shifts!inner(id)")
    .eq("type", "urgent")
    .eq("status", "posted")
    .eq("shifts.status", "open")
    .gt("shifts.starts_at", now.toISOString());
  if (error) throw new Error(`Couldn't find open call-outs: ${error.message}`);
  if (!data?.length) return 0;
  const settings = await getAllSettings();
  let told = 0;
  for (const job of data) {
    try {
      told += await notifyUrgentOffers(
        await matchJob(admin, job.id, settings, { now }),
      );
    } catch (error) {
      console.error(`Couldn't offer call-out ${job.id} again`, error);
    }
  }
  return told;
}

/**
 * Prices and matches ordinary work that wasn't when it was posted, as
 * matching failed (Codex review): an open shift still to come with no price
 * can't be booked ("not ready yet") until it has one. The call-out job runs
 * it every five minutes, as offerOpenCallouts() does for call-outs.
 * Returns how many jobs it priced.
 */
export async function priceUnpricedWork(now = new Date()): Promise<number> {
  const admin = createAdminClient();
  const shifts = await allRows("open shifts", (from, to) =>
    admin
      .from("shifts")
      .select("id, job_id, jobs!inner(type, status), shift_pay(shift_id)")
      .eq("status", "open")
      .eq("jobs.status", "posted")
      .neq("jobs.type", "urgent")
      .gt("starts_at", now.toISOString())
      .order("id")
      .range(from, to),
  );
  const jobIds = new Set(
    shifts.filter((shift) => !shift.shift_pay).map((shift) => shift.job_id),
  );
  if (jobIds.size === 0) return 0;
  const settings = await getAllSettings();
  let priced = 0;
  for (const jobId of jobIds) {
    try {
      await matchJob(admin, jobId, settings, { now });
      priced++;
    } catch (error) {
      console.error(`Couldn't price job ${jobId}`, error);
    }
  }
  return priced;
}

/**
 * Brings a worker's offers up to date: when they're activated or a check is
 * decided, and when they open the shift feed after changing their work
 * types, travel distance or blocked dates. Someone already looking at their
 * offers isn't told about them.
 */
export async function refreshWorkerMatches(
  workerId: string,
  { notify = true }: { notify?: boolean } = {},
) {
  try {
    const offers = await matchWorker(
      createAdminClient(),
      workerId,
      await getAllSettings(),
      { notify },
    );
    await notifyUrgentOffers(offers);
  } catch (error) {
    console.error("Couldn't match a worker to shifts", error);
  }
}
