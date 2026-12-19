import "server-only";

import { randomUUID } from "node:crypto";
import { cache } from "react";

import { getEmailSender, type EmailAttachment } from "@/adapters/email";
import { getAppPushSender } from "@/adapters/app-push";
import { getPushSender } from "@/adapters/push";
import { mayPass } from "@/adapters/send-error";
import { getSmsSender, textsEnabled } from "@/adapters/sms";
import { brand, contactLine } from "@/config/brand";
import {
  NOTIFICATION_CATEGORIES,
  TEMPLATES,
  type TemplateKey,
  type TemplateValues,
} from "@/config/notifications";
import {
  channelsFor,
  quietUntil,
  readPrefs,
  renderMessage,
  retryAt,
  type Channel,
} from "@/domain/notifications";
import { zoneOf } from "@/lib/format";
import { shiftSummary } from "@/lib/job-format";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/database.types";

import { requestOrigin } from "./request";
import { getAllSettings } from "./settings";

/**
 * Notifications (brief §5). Every message to a person goes through
 * notify(): it's kept for the app, and sent by push, text or email by who
 * they are and what they've turned off, waiting out quiet hours unless
 * it's urgent. Looking up who to tell needs the service-role key.
 */

type Admin = ReturnType<typeof createAdminClient>;

/** Admins' wording for each template they've changed, for this request. */
const loadOverrides = cache(async () => {
  const { data, error } = await createAdminClient()
    .from("notification_templates")
    .select("key, title, body");
  if (error) throw new Error(`Couldn't load templates: ${error.message}`);
  return new Map((data ?? []).map((row) => [row.key, row]));
});

/** A template as it's sent: an admin's wording, or the standard one. */
async function templateText(
  key: TemplateKey,
): Promise<{ title: string; body: string }> {
  const override = (await loadOverrides()).get(key);
  return override ?? { title: TEMPLATES[key].title, body: TEMPLATES[key].body };
}

async function render<K extends TemplateKey>(
  key: K,
  values: TemplateValues<K>,
  url: string | undefined,
) {
  const link = url ? new URL(url, await requestOrigin()).toString() : "";
  return renderMessage(
    await templateText(key),
    { brand: brand.name, contact: contactLine(), ...values },
    link,
    TEMPLATES[key],
  );
}

export type NotifyOptions = {
  /** A page in the app: linked from texts and emails, and opened from the app. */
  url?: string;
  /** Sends it once only, however often it's asked for. */
  dedupeKey?: string;
  /** Sends it now, even in quiet hours (urgent templates always go). */
  urgent?: boolean;
  /**
   * The shifts a booking message, reminder, call-out offer or email about a
   * job is about: if it no longer applies when it's due, it isn't sent
   * (STANDS_WHILE).
   */
  shiftIds?: readonly string[];
  /**
   * For a message to an owner or manager about their business's work or
   * account: the business. If they're no longer an owner or manager there
   * when it goes, or have closed their account, it goes to the business's
   * owners instead (Codex's review of the follow-up, 73).
   */
  businessId?: string;
};

/**
 * Tells someone something (brief §5). Never throws: a message that can't
 * be saved is logged, so it never undoes what the person just did, and
 * the result is false. Once saved, it's sent, and tried again until it
 * goes. Nobody archived is told anything, and the result says so: false,
 * as nothing was saved (Codex follow-up, 71).
 */
export async function notify<K extends TemplateKey>(
  key: K,
  profileId: string,
  values: TemplateValues<K>,
  options: NotifyOptions = {},
): Promise<boolean> {
  try {
    return await createNotification(key, profileId, values, options);
  } catch (error) {
    console.error(`Couldn't save ${key} for ${profileId}`, error);
    return false;
  }
}

/**
 * Who to tell, asked again if the database doesn't answer: a lookup that
 * fails is logged, never taken as nobody (Audit 04).
 */
async function lookUp<T>(
  who: string,
  query: () => PromiseLike<{
    data: T[] | null;
    error: { message: string } | null;
  }>,
): Promise<T[] | null> {
  for (let attempt = 1; ; attempt++) {
    const { data, error } = await query();
    if (!error) return data ?? [];
    if (attempt === 3) {
      console.error(`Couldn't find ${who} to tell: ${error.message}`);
      return null;
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 500));
  }
}

/** Tells every admin. True if each message was saved. */
export async function notifyAdmins<K extends TemplateKey>(
  key: K,
  values: TemplateValues<K>,
  options: NotifyOptions = {},
): Promise<boolean> {
  const admins = await lookUp("our team", () =>
    createAdminClient()
      .from("profiles")
      .select("id")
      .eq("role", "admin")
      .is("archived_at", null),
  );
  if (!admins) return false;
  return notifyEach(
    key,
    admins.map((person) => person.id),
    values,
    options,
  );
}

/** Tells the owners of a business about their account. True if each message was saved. */
export async function notifyBusinessOwners<K extends TemplateKey>(
  key: K,
  businessId: string,
  values: TemplateValues<K>,
  options: NotifyOptions = {},
): Promise<boolean> {
  const owners = await lookUp("the business's owners", () =>
    createAdminClient()
      .from("business_users")
      .select("profile_id")
      .eq("business_id", businessId)
      .eq("role", "owner")
      .is("archived_at", null)
      .not("profile_id", "is", null),
  );
  if (!owners) return false;
  return notifyEach(
    key,
    owners.flatMap((owner) => (owner.profile_id ? [owner.profile_id] : [])),
    values,
    forBusiness(options, businessId),
  );
}

/**
 * A business's message carries the business, to check its person is still
 * there as it goes, and a key, so an owner it's passed on to who already
 * has it isn't sent it again (73).
 */
function forBusiness(options: NotifyOptions, businessId: string) {
  return {
    ...options,
    businessId,
    dedupeKey: options.dedupeKey ?? randomUUID(),
  };
}

/** A job, for finding who looks after it now. */
export type JobContact = { postedBy: string | null; businessId: string };

/**
 * Who looks after a job at the business now (Codex follow-up, 71): whoever
 * posted it, while they're still an owner or manager there; once they've
 * left or closed their account, the business's owners. Null if the team
 * couldn't be looked up.
 */
export async function jobContacts(job: JobContact): Promise<string[] | null> {
  const team = await lookUp("the business's team", () =>
    createAdminClient()
      .from("business_users")
      .select("profile_id, role")
      .eq("business_id", job.businessId)
      .in("role", ["owner", "manager"])
      .is("archived_at", null)
      .not("profile_id", "is", null),
  );
  if (!team) return null;
  if (job.postedBy && team.some((member) => member.profile_id === job.postedBy))
    return [job.postedBy];
  return team.flatMap((member) =>
    member.role === "owner" && member.profile_id ? [member.profile_id] : [],
  );
}

/**
 * Tells the business about one of its jobs: whoever looks after it now
 * (`jobContacts()`). True if each message was saved; false if any wasn't,
 * or there was nobody to tell.
 */
export async function notifyJobContact<K extends TemplateKey>(
  key: K,
  job: JobContact,
  values: TemplateValues<K>,
  options: NotifyOptions = {},
): Promise<boolean> {
  const contacts = await jobContacts(job);
  if (contacts?.length === 0) {
    console.error(`Nobody at business ${job.businessId} to tell (${key})`);
  }
  if (!contacts?.length) return false;
  const withBusiness = forBusiness(options, job.businessId);
  // Whoever posted it keeps the job's own key, as before they could leave.
  if (contacts[0] === job.postedBy) {
    return notify(key, contacts[0], values, withBusiness);
  }
  return notifyEach(key, contacts, values, withBusiness);
}

/** Tells each person, once each with a key (`<key>:<person>`). True if each message was saved. */
async function notifyEach<K extends TemplateKey>(
  key: K,
  people: readonly string[],
  values: TemplateValues<K>,
  options: NotifyOptions,
): Promise<boolean> {
  let saved = true;
  for (const person of people) {
    saved =
      (await notify(key, person, values, {
        ...options,
        dedupeKey: options.dedupeKey && `${options.dedupeKey}:${person}`,
      })) && saved;
  }
  return saved;
}

/** How to reach someone now: their details, settings and devices. */
async function contactOf(admin: Admin, profileId: string) {
  const [person, browsers, phones] = await Promise.all([
    admin
      .from("profiles")
      .select(
        "email, phone, notification_prefs, archived_at, workers(home_state)",
      )
      .eq("id", profileId)
      .maybeSingle(),
    admin
      .from("push_subscriptions")
      .select("id, endpoint, p256dh, auth")
      .eq("profile_id", profileId),
    getAppPushSender()
      ? admin
          .from("app_devices")
          .select("id, token, platform")
          .eq("profile_id", profileId)
      : { data: [], error: null },
  ]);
  const error = person.error ?? browsers.error ?? phones.error;
  if (error) throw new Error(`Couldn't look them up: ${error.message}`);
  if (!person.data) return null;
  return {
    ...person.data,
    browsers: browsers.data ?? [],
    phones: phones.data ?? [],
  };
}

type Contact = NonNullable<Awaited<ReturnType<typeof contactOf>>>;

/** Where a message goes now, by who they are and what they've turned off. */
function channelsNow(key: TemplateKey, contact: Contact): Channel[] {
  const template = TEMPLATES[key];
  return channelsFor(
    {
      audience: template.audience,
      hasPush: contact.browsers.length + contact.phones.length > 0,
      canText: !!contact.phone && textsEnabled(),
      hasEmail: !!contact.email,
    },
    template.category,
    NOTIFICATION_CATEGORIES[template.category],
    readPrefs(contact.notification_prefs),
  );
}

/** Quiet hours are the person's own nights: a worker's home state, or Sydney for everyone else. */
async function afterQuietHours(at: Date, contact: Contact): Promise<Date> {
  const { quiet_hours } = await getAllSettings();
  return quietUntil(at, quiet_hours, zoneOf(contact.workers?.home_state)) ?? at;
}

/** Saves a message and sends it if it's due. False if they can't be told: no account, or a closed one. */
async function createNotification<K extends TemplateKey>(
  key: K,
  profileId: string,
  values: TemplateValues<K>,
  options: NotifyOptions,
): Promise<boolean> {
  const admin = createAdminClient();
  const template = TEMPLATES[key];
  const [contact, message] = await Promise.all([
    contactOf(admin, profileId),
    render(key, values, options.url),
  ]);
  if (!contact || contact.archived_at) return false;
  const now = new Date();
  const urgent = ("urgent" in template && template.urgent) || !!options.urgent;
  const sendAfter = urgent ? now : await afterQuietHours(now, contact);
  const { data: saved, error } = await admin
    .from("notifications")
    .upsert(
      {
        profile_id: profileId,
        template: key,
        title: message.title,
        body: message.short,
        message: message.text,
        url: options.url ?? null,
        // How we'd reach them now; it's worked out again when it's sent.
        channels: channelsNow(key, contact),
        urgent,
        send_after: sendAfter.toISOString(),
        dedupe_key: options.dedupeKey ?? null,
        shift_ids: [...(options.shiftIds ?? [])],
        business_id: options.businessId ?? null,
      },
      { onConflict: "dedupe_key", ignoreDuplicates: true },
    )
    .select("id");
  if (error) throw new Error(`Couldn't save it: ${error.message}`);
  // No id: it was saved before, with the same key.
  const id = saved?.[0]?.id;
  if (id && sendAfter <= now) await sendNow(admin, id);
  return true;
}

/** How long someone's request waits for an email service's speed limit; the rest go with the next run of the job. */
const INLINE_WAIT_MS = 3_000;

/**
 * Sends a message that's due now, unless something else is already
 * sending it (null then).
 */
async function sendNow(admin: Admin, id: string): Promise<Outcome | null> {
  const { data, error } = await admin.rpc("claim_notifications", {
    p_ids: [id],
    p_limit: 1,
  });
  if (error) {
    console.error(`Couldn't send message ${id} yet`, error);
    return null;
  }
  const [row] = data ?? [];
  return row ? tryOnce(admin, row, INLINE_WAIT_MS) : null;
}

/** Tries a message again now, for Admin → Unsent messages' "Try again". */
export async function sendMessageNow(id: string): Promise<Outcome | null> {
  return sendNow(createAdminClient(), id);
}

type Claimed = Database["public"]["Tables"]["notifications"]["Row"];
export type Outcome =
  "delivered" | "inApp" | "retrying" | "gaveUp" | "withdrawn" | "error";

/** One try, for the job or straight after a message is made. */
async function tryOnce(
  admin: Admin,
  row: Claimed,
  maxWaitMs: number,
): Promise<Outcome> {
  try {
    return await deliver(admin, row, maxWaitMs);
  } catch (error) {
    console.error(`Couldn't send message ${row.id} this time`, error);
    // Its claim runs out in two minutes and it's tried again, while it's
    // still worth it.
    if (retryAt(row, new Date())) return "error";
    await finish(admin, row, {
      gave_up_at: new Date().toISOString(),
      last_error: errorText(error),
    }).catch(() => undefined);
    return "gaveUp";
  }
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}

/**
 * Messages that no longer apply once the booking or shift they're about
 * has changed (Audit 04): a booking message or reminder needs the worker
 * still booked on one of its shifts that hasn't started, and a call-out
 * offer a shift still open. A business's email about its job needs it
 * still true (Codex re-check): the first applicant's, someone still applied
 * for a shift to come, and the all-booked one, no shift open and the one
 * it gives as the start still booked and to come.
 */
const STANDS_WHILE: Partial<
  Record<TemplateKey, "booked" | "open" | "applied" | "filled">
> = {
  booked: "booked",
  reminder_day_before: "booked",
  reminder_soon: "booked",
  short_rest_worker: "booked",
  urgent_offer: "open",
  first_applicant: "applied",
  job_filled: "filled",
};

type Standing = {
  ids: string[];
  ended: "booking_ended" | "offer_closed" | "job_changed";
  /** For an email about a job, the job. */
  jobId?: string;
};

/**
 * The shifts a message still applies to when it's due (STANDS_WHILE), and
 * why it's withdrawn if there are none. Null for a message that isn't
 * about shifts.
 */
async function standingShifts(
  admin: Admin,
  row: Claimed,
  now: Date,
): Promise<Standing | null> {
  const needs = STANDS_WHILE[row.template as TemplateKey];
  if (!needs || row.shift_ids.length === 0) return null;
  if (needs === "applied" || needs === "filled") {
    return jobStillTrue(admin, row, needs, now);
  }
  if (needs === "booked") {
    const { data, error } = await admin
      .from("assignments")
      .select("shift_id, workers!inner(profile_id), shifts!inner(starts_at)")
      .in("shift_id", row.shift_ids)
      .eq("status", "confirmed")
      .eq("workers.profile_id", row.profile_id)
      .gt("shifts.starts_at", now.toISOString());
    if (error) throw new Error(`Couldn't check its shifts: ${error.message}`);
    const ids = new Set((data ?? []).map((booking) => booking.shift_id));
    return { ids: [...ids], ended: "booking_ended" };
  }
  const { data, error } = await admin
    .from("shifts")
    .select("id")
    .in("id", row.shift_ids)
    .eq("status", "open")
    .gt("starts_at", now.toISOString());
  if (error) throw new Error(`Couldn't check its shifts: ${error.message}`);
  return { ids: (data ?? []).map((shift) => shift.id), ended: "offer_closed" };
}

/** A business's email about its job, checked against the job as it is now. */
async function jobStillTrue(
  admin: Admin,
  row: Claimed,
  needs: "applied" | "filled",
  now: Date,
): Promise<Standing> {
  const { data, error } = await admin
    .from("shifts")
    .select(
      "job_id, jobs!inner(status, shifts(id, status, starts_at, applications(status)))",
    )
    .eq("id", row.shift_ids[0]!)
    .maybeSingle();
  if (error) throw new Error(`Couldn't check its job: ${error.message}`);
  const job = data?.jobs;
  const toCome = (job?.shifts ?? []).filter(
    (shift) => Date.parse(shift.starts_at) > now.getTime(),
  );
  const stands =
    job?.status === "posted" &&
    (needs === "applied"
      ? toCome.some((shift) =>
          shift.applications.some(
            (application) => application.status === "applied",
          ),
        )
      : !job.shifts.some((shift) => shift.status === "open") &&
        row.shift_ids.every((id) =>
          toCome.some((shift) => shift.id === id && shift.status === "filled"),
        ));
  return {
    ids: stands ? row.shift_ids : [],
    ended: "job_changed",
    jobId: data?.job_id,
  };
}

/**
 * After a business's email about its job is withdrawn, it can go again once
 * it's true again: its key is free and the job is no longer marked told.
 */
async function untell(admin: Admin, row: Claimed, jobId: string) {
  const { error } = await admin
    .from("jobs")
    .update(
      row.template === "job_filled"
        ? { filled_emailed_at: null }
        : { first_applicant_emailed_at: null },
    )
    .eq("id", jobId);
  if (error) console.error(`Couldn't reopen job ${jobId}'s email`, error);
}

/**
 * A booking confirmation that waited, rewritten to name only the shifts
 * the worker is still booked on (Audit 05).
 */
async function rewriteBooked(
  admin: Admin,
  row: Claimed,
  shiftIds: string[],
): Promise<Claimed> {
  const { data: shifts, error } = await admin
    .from("shifts")
    .select(
      "starts_at, ends_at, jobs(categories(name), businesses(trading_name, legal_name), sites(suburb, state))",
    )
    .in("id", shiftIds);
  if (error) throw new Error(`Couldn't rewrite it: ${error.message}`);
  const job = shifts?.[0]?.jobs;
  if (!job) throw new Error("Couldn't rewrite it: its job is missing");
  const message = await render(
    "booked",
    {
      work: job.categories?.name ?? "Work",
      business:
        job.businesses?.trading_name ?? job.businesses?.legal_name ?? "",
      suburb: job.sites?.suburb ?? "",
      shifts: shiftSummary(shifts, zoneOf(job.sites?.state)),
    },
    row.url ?? undefined,
  );
  const words = {
    title: message.title,
    body: message.short,
    message: message.text,
    shift_ids: shiftIds,
  };
  const { error: saveError } = await admin
    .from("notifications")
    .update(words)
    .eq("id", row.id)
    .eq("attempts", row.attempts);
  if (saveError) throw new Error(`Couldn't rewrite it: ${saveError.message}`);
  return { ...row, ...words };
}

/**
 * Whether someone a business's message is for is still an owner or manager
 * there. A lookup that fails throws, so it's tried again rather than taken
 * as gone.
 */
async function stillThere(admin: Admin, row: Claimed): Promise<boolean> {
  const { data, error } = await admin
    .from("business_users")
    .select("id")
    .eq("business_id", row.business_id!)
    .eq("profile_id", row.profile_id)
    .in("role", ["owner", "manager"])
    .is("archived_at", null);
  if (error) throw new Error(`Couldn't check the team: ${error.message}`);
  return (data ?? []).length > 0;
}

/**
 * A business's message for someone who has left its team, or closed their
 * account, goes to its owners instead, as it was written (Codex's review of
 * the follow-up, 73). Each copy has a key of its own, so trying again makes
 * no second one, and waits out the owner's quiet hours.
 */
async function passOn(admin: Admin, row: Claimed, now: Date) {
  const owners = await lookUp("the business's owners", () =>
    admin
      .from("business_users")
      .select("profile_id")
      .eq("business_id", row.business_id!)
      .eq("role", "owner")
      .is("archived_at", null)
      .not("profile_id", "is", null),
  );
  if (!owners) throw new Error("Couldn't find the business's owners");
  // The business's key for it: an owner's own copy has their id on the end
  // (`notifyEach()`), so another owner who already has theirs isn't sent it
  // again.
  const theirs = `:${row.profile_id}`;
  const key = row.dedupe_key?.endsWith(theirs)
    ? row.dedupe_key.slice(0, -theirs.length)
    : (row.dedupe_key ?? `passed_on/${row.id}`);
  let passed = false;
  for (const { profile_id: person } of owners) {
    if (!person || person === row.profile_id) continue;
    const contact = await contactOf(admin, person);
    if (!contact || contact.archived_at) continue;
    const { error } = await admin.from("notifications").upsert(
      {
        profile_id: person,
        template: row.template,
        title: row.title,
        body: row.body,
        message: row.message,
        url: row.url,
        channels: channelsNow(row.template as TemplateKey, contact),
        urgent: row.urgent,
        send_after: (row.urgent
          ? now
          : await afterQuietHours(now, contact)
        ).toISOString(),
        dedupe_key: `${key}:${person}`,
        shift_ids: row.shift_ids,
        business_id: row.business_id,
      },
      { onConflict: "dedupe_key", ignoreDuplicates: true },
    );
    if (error) throw new Error(`Couldn't pass it on: ${error.message}`);
    passed = true;
  }
  if (!passed) {
    console.error(
      `Nobody at business ${row.business_id} to pass ${row.id} on to`,
    );
  }
}

/**
 * One try at a claimed message (Audit 04): withdrawn if it no longer
 * applies, and a booking confirmation lists only the shifts still booked
 * (Audit 05); a business's message for someone no longer on its team goes
 * to its owners instead (73); otherwise sent each way that reaches them
 * now. It's done once any service accepts it. A failure that may pass is
 * tried again later, while it's still worth it (`retryAt()`); any other is
 * given up. A worker whose devices all turned push off gets an email
 * instead.
 */
async function deliver(
  admin: Admin,
  claimed: Claimed,
  maxWaitMs: number,
): Promise<Outcome> {
  const now = new Date();
  const contact = await contactOf(admin, claimed.profile_id);
  const open = !!contact && !contact.archived_at;
  // A closed account's business message still goes on, if it applies.
  const shifts =
    open || claimed.business_id
      ? await standingShifts(admin, claimed, now)
      : null;
  const ended = shifts?.ids.length === 0 ? shifts.ended : null;
  const withdrawn =
    ended ??
    (!open
      ? "account_closed"
      : claimed.business_id && !(await stillThere(admin, claimed))
        ? "left_business"
        : null);
  if (!contact || withdrawn) {
    if (claimed.business_id && !ended) await passOn(admin, claimed, now);
    const jobChanged = withdrawn === "job_changed";
    await finish(admin, claimed, {
      withdrawn_at: now.toISOString(),
      withdrawn_reason: withdrawn ?? "account_closed",
      ...(jobChanged && { dedupe_key: null }),
    });
    if (jobChanged && shifts?.jobId) await untell(admin, claimed, shifts.jobId);
    return "withdrawn";
  }
  const row =
    claimed.template === "booked" &&
    shifts &&
    shifts.ids.length < new Set(claimed.shift_ids).size
      ? await rewriteBooked(admin, claimed, shifts.ids)
      : claimed;

  const channels = channelsNow(row.template as TemplateKey, contact);
  const delivered: Channel[] = [];
  const errors: string[] = [];
  let mayRetry = false;
  const failed = (channel: Channel, error: unknown) => {
    errors.push(`${channel}: ${errorText(error)}`);
    mayRetry ||= channel !== "sms" && mayPass(error);
  };

  // Texts go at most once: marked first, never tried again.
  const sms = getSmsSender();
  if (channels.includes("sms") && contact.phone && sms && !row.texted_at) {
    const { data: marked } = await admin
      .from("notifications")
      .update({ texted_at: now.toISOString() })
      .eq("id", row.id)
      .is("texted_at", null)
      .select("id");
    if (marked?.length) {
      try {
        await sms.send({
          to: contact.phone,
          body: `${brand.name}: ${row.message}`,
          urgent: row.urgent,
        });
        delivered.push("sms");
      } catch (error) {
        failed("sms", error);
      }
    }
  }

  let email = channels.includes("email");
  if (channels.includes("push")) {
    const result = await push(admin, row, contact);
    if (result.reached) delivered.push("push");
    else if (contact.email) email = true;
    else failed("push", result.error);
  }

  if (email && contact.email) {
    try {
      await getEmailSender().send(
        {
          to: contact.email,
          subject: row.title,
          text: row.message,
          tag: row.template,
          // The same every try, so a send that worked but wasn't recorded
          // isn't sent twice.
          idempotencyKey: `notification/${row.id}`,
        },
        { maxWaitMs },
      );
      delivered.push("email");
    } catch (error) {
      failed("email", error);
    }
  }

  const lastError = errors.length > 0 ? errors.join("; ").slice(0, 500) : null;
  if (delivered.length > 0) {
    await finish(admin, row, {
      delivered_at: now.toISOString(),
      delivered_by: delivered,
      last_error: lastError,
    });
    return "delivered";
  }
  if (!lastError) {
    // Nothing to send: they've turned this kind off, so it's in the app only.
    await finish(admin, row, {});
    return "inApp";
  }
  const again = mayRetry ? retryAt(row, now) : null;
  if (again) {
    const { error } = await admin
      .from("notifications")
      .update({
        send_after: (row.urgent
          ? again
          : await afterQuietHours(again, contact)
        ).toISOString(),
        claimed_until: null,
        last_error: lastError,
      })
      .eq("id", row.id)
      .eq("attempts", row.attempts);
    if (error) throw new Error(`Couldn't put it back: ${error.message}`);
    return "retrying";
  }
  await finish(admin, row, {
    gave_up_at: now.toISOString(),
    last_error: lastError,
  });
  return "gaveUp";
}

/**
 * Marks a message finished (`sent_at`), if this try still holds it: one
 * cut off part-way has been claimed again, by its attempt.
 */
async function finish(
  admin: Admin,
  row: Claimed,
  fields: Database["public"]["Tables"]["notifications"]["Update"],
) {
  const { error } = await admin
    .from("notifications")
    .update({ ...fields, sent_at: new Date().toISOString() })
    .eq("id", row.id)
    .eq("attempts", row.attempts);
  if (error) throw new Error(`Couldn't record it: ${error.message}`);
}

/**
 * Sends to each of the person's devices, tagged with the message's id so
 * one sent again replaces the first. Reached if any took it; a device
 * that's gone is forgotten.
 */
async function push(
  admin: Admin,
  row: Claimed,
  contact: Contact,
): Promise<{ reached: boolean; error?: unknown }> {
  const notification = {
    recipient: contact.email ?? contact.phone ?? row.profile_id,
    title: row.title,
    body: row.body,
    url: row.url ?? undefined,
    tag: row.id,
  };
  let reached = false;
  let lastError: unknown;
  const done = async (
    table: "push_subscriptions" | "app_devices",
    id: string,
    result: { id: string } | "gone",
  ) => {
    if (result === "gone") {
      await admin.from(table).delete().eq("id", id);
    } else {
      reached = true;
      await admin
        .from(table)
        .update({ last_used_at: new Date().toISOString() })
        .eq("id", id);
    }
  };
  for (const device of contact.browsers) {
    try {
      const result = await getPushSender().send(
        {
          endpoint: device.endpoint,
          keys: { p256dh: device.p256dh, auth: device.auth },
        },
        notification,
      );
      await done("push_subscriptions", device.id, result);
    } catch (error) {
      console.error("Couldn't push to a device", error);
      lastError = error;
    }
  }
  // The phone apps (docs/apps.md), through Firebase.
  const appPush = getAppPushSender();
  for (const phone of appPush ? contact.phones : []) {
    try {
      const result = await appPush!.send(
        { token: phone.token, platform: phone.platform as "ios" | "android" },
        notification,
      );
      await done("app_devices", phone.id, result);
    } catch (error) {
      console.error("Couldn't send to a phone", error);
      lastError = error;
    }
  }
  return { reached, error: lastError ?? new Error("No devices") };
}

/**
 * The notifications job, every minute (Audit 04): messages due, urgent
 * first, then oldest, including those held for quiet hours and failed
 * sends due another try. It stops taking more after `budgetMs`; any it
 * claimed but didn't finish are tried again once their claim runs out.
 */
export async function sendDueNotifications(budgetMs = 45_000) {
  const admin = createAdminClient();
  const started = Date.now();
  const counts: Record<Outcome, number> = {
    delivered: 0,
    inApp: 0,
    retrying: 0,
    gaveUp: 0,
    withdrawn: 0,
    error: 0,
  };
  while (Date.now() - started < budgetMs) {
    const { data, error } = await admin.rpc("claim_notifications", {
      p_limit: 10,
    });
    if (error) throw new Error(`Couldn't find messages: ${error.message}`);
    if (!data?.length) break;
    for (const row of data) {
      const left = budgetMs - (Date.now() - started);
      counts[await tryOnce(admin, row, Math.max(0, left))]++;
    }
  }
  return counts;
}

/**
 * An email from a template to an address that may not be a user yet,
 * like a team invitation or an invoice to the accounts email. Throws if
 * it can't be sent.
 */
export async function emailTemplate<K extends TemplateKey>(
  key: K,
  to: string,
  values: TemplateValues<K>,
  options: {
    url?: string;
    attachments?: EmailAttachment[];
    idempotencyKey?: string;
  } = {},
): Promise<void> {
  const message = await render(key, values, options.url);
  await getEmailSender().send({
    to,
    subject: message.title,
    text: message.text,
    tag: key,
    attachments: options.attachments,
    idempotencyKey: options.idempotencyKey,
  });
}
