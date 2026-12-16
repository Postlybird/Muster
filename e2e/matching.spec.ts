import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";

import { loadMatchingSettings } from "../scripts/seed/steps/matches";
import { matchJob, matchWorker } from "../src/lib/matching";
import { allRows } from "../src/lib/supabase/all-rows";
import type { Database } from "../src/lib/supabase/database.types";
import { postTestJob, serviceClient } from "./helpers";

// Matching saves a row for each shift and each worker in its work type, and
// reads back when each worker was told about a shift. The database returns
// at most 1,000 rows a request without saying so (Audit 04).

test.skip(({ isMobile }) => isMobile, "Nothing on screen: once is enough");

const DAY = 86_400_000;
const job = {
  business: "Harbour Restoration",
  site: "Granville flood job",
  category: "Restoration technician",
  fillMode: "pick",
} as const;
const service = () => serviceClient() as unknown as SupabaseClient<Database>;

async function check(
  request: PromiseLike<{ error: { message: string } | null }>,
) {
  const { error } = await request;
  if (error) throw new Error(error.message);
}

// Jobs these tests make, removed afterwards with everything matching saved.
const made: string[] = [];
test.afterEach(async () => {
  const supabase = service();
  for (const jobId of made.splice(0)) {
    const shifts = await allRows("test shifts", (from, to) =>
      supabase
        .from("shifts")
        .select("id")
        .eq("job_id", jobId)
        .order("id")
        .range(from, to),
    );
    const ids = shifts.map((shift) => shift.id);
    // 100 at a time keeps each request's address short.
    for (let i = 0; i < ids.length; i += 100) {
      const some = ids.slice(i, i + 100);
      await check(supabase.from("shift_matches").delete().in("shift_id", some));
      await check(supabase.from("shift_pay").delete().in("shift_id", some));
    }
    await check(supabase.from("shifts").delete().eq("job_id", jobId));
    await check(supabase.from("job_credentials").delete().eq("job_id", jobId));
    await check(supabase.from("jobs").delete().eq("id", jobId));
  }
});

test("matching a job again keeps when each worker was told, past 1,000 matches (Audit 04)", async () => {
  test.setTimeout(120_000);
  const supabase = service();
  const { jobId, shiftId } = await postTestJob(job);
  made.push(jobId);
  // The demo has fewer workers in the work type than a real one, so the job
  // has more shifts, a day apart: over 1,200 matches in all.
  const [{ count: workers }, { data: first }] = await Promise.all([
    supabase
      .from("shift_matches")
      .select("worker_id", { count: "exact", head: true })
      .eq("shift_id", shiftId),
    supabase
      .from("shifts")
      .select("starts_at, ends_at")
      .eq("id", shiftId)
      .single(),
  ]);
  expect(workers).toBeGreaterThan(0);
  const later = (time: string, days: number) =>
    new Date(new Date(time).getTime() + days * DAY).toISOString();
  await check(
    supabase.from("shifts").insert(
      Array.from({ length: Math.ceil(1200 / workers!) - 1 }, (_, i) => ({
        job_id: jobId,
        starts_at: later(first!.starts_at, i + 1),
        ends_at: later(first!.ends_at, i + 1),
        headcount: 1,
      })),
    ),
  );
  const settings = await loadMatchingSettings(supabase);
  await matchJob(supabase, jobId, settings, { notify: false });
  const { data: shifts } = await supabase
    .from("shifts")
    .select("id")
    .eq("job_id", jobId);
  const ids = shifts!.map((shift) => shift.id);
  // Every worker was told about every shift an hour ago.
  const told = new Date(Date.now() - 3_600_000).toISOString();
  await check(
    supabase
      .from("shift_matches")
      .update({ notified_at: told })
      .in("shift_id", ids),
  );

  await matchJob(supabase, jobId, settings, { notify: true });
  const [{ count: matches }, { count: kept }] = await Promise.all([
    supabase
      .from("shift_matches")
      .select("worker_id", { count: "exact", head: true })
      .in("shift_id", ids),
    supabase
      .from("shift_matches")
      .select("worker_id", { count: "exact", head: true })
      .in("shift_id", ids)
      .eq("notified_at", told),
  ]);
  expect(matches).toBeGreaterThanOrEqual(1200);
  expect(kept).toBe(matches);
});

test("matching a worker keeps when they were told, after 1,100 past shifts (Audit 04)", async () => {
  test.setTimeout(120_000);
  const supabase = service();
  const { data: ethan } = await supabase
    .from("workers")
    .select("id")
    .eq("legal_first_name", "Ethan")
    .eq("legal_last_name", "Murphy")
    .single();
  // Ethan's history: 1,100 shifts offered to him that are over.
  const history = await postTestJob(job);
  made.push(history.jobId);
  const past = Array.from({ length: 1100 }, (_, i) => {
    const start = Date.now() - (i + 1) * DAY;
    return {
      id: randomUUID(),
      job_id: history.jobId,
      starts_at: new Date(start).toISOString(),
      ends_at: new Date(start + 2 * 3_600_000).toISOString(),
      headcount: 1,
    };
  });
  await check(supabase.from("shifts").insert(past));
  await check(
    supabase.from("shift_matches").insert(
      past.map((shift) => ({
        shift_id: shift.id,
        worker_id: ethan!.id,
        eligible: true,
      })),
    ),
  );

  // Then he's told about a new shift.
  const { jobId, shiftId } = await postTestJob(job);
  made.push(jobId);
  const told = new Date(Date.now() - 3_600_000).toISOString();
  await check(
    supabase
      .from("shift_matches")
      .update({ notified_at: told })
      .eq("shift_id", shiftId)
      .eq("worker_id", ethan!.id),
  );

  await matchWorker(supabase, ethan!.id, await loadMatchingSettings(supabase), {
    notify: true,
  });
  const { data: match } = await supabase
    .from("shift_matches")
    .select("notified_at")
    .eq("shift_id", shiftId)
    .eq("worker_id", ethan!.id)
    .single();
  expect(new Date(match!.notified_at!).toISOString()).toBe(told);
});
