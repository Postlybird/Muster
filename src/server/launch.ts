import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";

import { allRows } from "@/lib/supabase/all-rows";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/database.types";

import { notify } from "./notifications";
import { getAllSettings } from "./settings";

/**
 * When shifts start ("in early 2027"), while the launch notice is on, or
 * null (owner, 20/11/2026). Never throws: without the settings, there's no
 * notice.
 */
export const launchNotice = cache(async (): Promise<string | null> => {
  try {
    const settings = await getAllSettings();
    return settings.launch_notice ? settings.launch_notice_when : null;
  } catch {
    return null;
  }
});

/**
 * How many people one press of "Email everyone" tells. The email plan
 * sends 100 a day to start with, and sign-in codes need some of them.
 */
export const LAUNCH_BATCH = 80;

/** What one press of "Email everyone" did. */
export type Announced = {
  /** People whose message was saved, so it goes. */
  told: number;
  /** People in this batch whose message couldn't be saved: still to tell. */
  notSaved: number;
  /** Everyone still to tell, those included. */
  left: number;
};

/**
 * Tells everyone who has signed up, workers and business users, that we're
 * open for shifts: once each (its dedupe key), a batch at a time. Only a
 * saved message counts as telling them (Audit 05): anyone whose message
 * couldn't be saved is still to tell, and first in line next time.
 */
export async function announceLaunch(): Promise<Announced> {
  const admin = createAdminClient();
  const [people, alreadyTold] = await Promise.all([
    allRows("people", (from, to) =>
      admin
        .from("profiles")
        .select("id, role")
        .in("role", ["worker", "business_user"])
        .is("archived_at", null)
        .order("id")
        .range(from, to),
    ),
    allRows("launch messages", (from, to) =>
      admin
        .from("notifications")
        .select("profile_id")
        .like("dedupe_key", "launch_open:%")
        .order("id")
        .range(from, to),
    ),
  ]);
  const told = new Set(alreadyTold.map((row) => row.profile_id));
  const waiting = people.filter((person) => !told.has(person.id));
  const batch = waiting.slice(0, LAUNCH_BATCH);
  // A few at a time, so a batch doesn't take minutes.
  let saved = 0;
  for (let i = 0; i < batch.length; i += 5) {
    const results = await Promise.all(
      batch.slice(i, i + 5).map((person) => {
        const options = { dedupeKey: `launch_open:${person.id}` };
        return person.role === "worker"
          ? notify(
              "launch_open_worker",
              person.id,
              {},
              {
                ...options,
                url: "/worker/shifts",
              },
            )
          : notify(
              "launch_open_business",
              person.id,
              {},
              {
                ...options,
                url: "/business/post",
              },
            );
      }),
    );
    saved += results.filter(Boolean).length;
  }
  return {
    told: saved,
    notSaved: batch.length - saved,
    left: waiting.length - saved,
  };
}

/** What the admin is told after a press, with what's really gone so far. */
export function announcedText(
  { told, notSaved, left }: Announced,
  sofar: string,
): string {
  if (told === 0 && left === 0) {
    return `Everyone has already been told. ${sofar}`;
  }
  const missed =
    notSaved > 0
      ? ` ${notSaved} couldn't be added to the queue, so they haven't been told yet.`
      : "";
  const rest =
    left > 0
      ? ` ${left} still to tell: press it again for the next ${LAUNCH_BATCH}, tomorrow on the free email plan (it sends 100 emails a day).`
      : "";
  return `This time, ${told} more people.${missed} ${sofar}${rest}`;
}

/**
 * Where the messages saying we're open are up to (Audit 04): sent (or in
 * the app, for anyone who turned these off), waiting to be sent (held for
 * quiet hours, or to try again), or couldn't be sent. Read with the
 * admin's own access.
 */
export async function launchProgress(supabase: SupabaseClient<Database>) {
  const launch = () =>
    supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .like("dedupe_key", "launch_open:%");
  const [sent, waiting, failed] = await Promise.all([
    launch()
      .not("sent_at", "is", null)
      .is("gave_up_at", null)
      .is("withdrawn_at", null),
    launch().is("sent_at", null),
    launch().not("gave_up_at", "is", null),
  ]);
  const error = sent.error ?? waiting.error ?? failed.error;
  if (error) {
    throw new Error(`Couldn't count the launch messages: ${error.message}`);
  }
  return {
    sent: sent.count ?? 0,
    waiting: waiting.count ?? 0,
    failed: failed.count ?? 0,
  };
}

/** "So far: 78 sent, 1 waiting to be sent, 1 couldn't be sent." */
export function launchProgressText(progress: {
  sent: number;
  waiting: number;
  failed: number;
}): string {
  return `So far: ${progress.sent} sent, ${progress.waiting} waiting to be sent, ${progress.failed} couldn't be sent.`;
}
