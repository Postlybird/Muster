import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

import type {
  Audience,
  CategoryDefinition,
  NotificationCategory,
} from "@/config/notifications";

/**
 * Notifications (brief §5): filling in templates, choosing where each
 * message goes, and holding non-urgent ones through quiet hours.
 */

export type Channel = "push" | "sms" | "email";

/**
 * A `{{name}}` placeholder, on one line, so a sentence can't hide one
 * across a line break (Codex pre-pilot re-check).
 */
const PLACEHOLDER = /\{\{[ \t]*([^{}\n]*?)[ \t]*\}\}/g;

/**
 * Fills `{{name}}` placeholders (unknown ones are left empty) and tidies
 * the gaps empty values leave: doubled spaces and empty paragraphs.
 */
export function fillTemplate(
  text: string,
  values: Readonly<Record<string, string>>,
): string {
  return text
    .replace(PLACEHOLDER, (_, name: string) => values[name] ?? "")
    .split("\n")
    .map((line) => line.replace(/[ \t]{2,}/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Problems with a template an admin wrote: placeholders it can't fill, and
 * any of `offScreen`, which stay off phone screens, so can't go here.
 */
export function templateProblems(
  text: string,
  allowed: readonly string[],
  offScreen: readonly string[] = [],
): string[] {
  const names = [
    ...new Set([...text.matchAll(PLACEHOLDER)].map((match) => match[1]!)),
  ];
  const problems = names.flatMap((name) =>
    !allowed.includes(name)
      ? [`{{${name}}} isn't something this message can fill in`]
      : offScreen.includes(name)
        ? [`{{${name}}} stays off phone screens, so it can't go here`]
        : [],
  );
  const stray = text.replace(PLACEHOLDER, "");
  if (stray.includes("{{") || stray.includes("}}")) {
    problems.push("Each placeholder needs {{ and }} around its name");
  }
  return problems;
}

const LINK_MARK = "\u0000";

/** A template's sentences (each with its space after) on each line. */
const SENTENCE = /[^.!?\n]*(?:[.!?]+["'”’)]*|$)[ \t]*/g;

/**
 * A template without the sentences that have any of these placeholders,
 * decided on its wording, before anything is filled in.
 */
function withoutSentencesUsing(body: string, names: readonly string[]): string {
  if (names.length === 0) return body;
  return body
    .split("\n")
    .map((line) =>
      (line.match(SENTENCE) ?? [])
        .filter(
          (sentence) =>
            ![...sentence.matchAll(PLACEHOLDER)].some((match) =>
              names.includes(match[1]!),
            ),
        )
        .join(""),
    )
    .join("\n");
}

/** Placeholders a message keeps off phone screens (`TemplateDefinition`). */
export type OffScreen = {
  /** Their sentences are left out, like an address's. */
  privateValues?: readonly string[];
  /** Only they are left out, like a note a business wrote. */
  freeText?: readonly string[];
};

/**
 * A message as text and email show it (with the link), and as the app and
 * push notifications show it, where tapping opens the link: the sentence
 * with the link is left out, and so is any with a private value, like an
 * address, which stays off phone screens (Codex re-check), and what a
 * business or our team wrote (Codex pre-pilot re-check). The heading, which
 * phones show too, has neither.
 */
export function renderMessage(
  template: { title: string; body: string },
  values: Readonly<Record<string, string>>,
  link: string,
  { privateValues = [], freeText = [] }: OffScreen = {},
): { title: string; text: string; short: string } {
  const onScreen = {
    ...values,
    ...Object.fromEntries(
      [...privateValues, ...freeText].map((name) => [name, ""]),
    ),
  };
  const marked = fillTemplate(
    withoutSentencesUsing(template.body, privateValues),
    { ...onScreen, link: LINK_MARK },
  );
  const at = marked.indexOf(LINK_MARK);
  let short = marked;
  if (at >= 0) {
    // The link's sentence starts after the last sentence end before it
    // (a full stop, perhaps with a closing quote, or a line break).
    let start = 0;
    for (const end of marked.slice(0, at).matchAll(/[.!?]["'”’)]*\s|\n/g)) {
      start = end.index + end[0].length;
    }
    const after = marked.slice(at + 1);
    const end = after.search(/[.!?](\s|$)|\n/);
    short = fillTemplate(
      `${marked.slice(0, start)}${end >= 0 ? after.slice(end + 1) : ""}`,
      {},
    );
  }
  return {
    title: fillTemplate(template.title, { ...onScreen, link }),
    text: fillTemplate(template.body, { ...values, link }),
    short: short.replaceAll(LINK_MARK, ""),
  };
}

export type NotificationPrefs = Partial<Record<NotificationCategory, boolean>>;

/** Stored preferences, ignoring anything that isn't a yes or no. */
export function readPrefs(raw: unknown): NotificationPrefs {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw).filter(([, value]) => typeof value === "boolean"),
  ) as NotificationPrefs;
}

/**
 * Where a message goes (brief §5). Workers get push notifications in the
 * installed app, or emails if they haven't turned them on. Texts are only
 * for urgent call-outs, as well (owner, 16/11/2026), and only once texts
 * are on and the worker has a mobile (`canText`). Businesses and our team
 * get emails. A category someone turned off stays in the app only, unless
 * it's critical.
 */
export function channelsFor(
  recipient: {
    audience: Audience;
    hasPush: boolean;
    canText: boolean;
    hasEmail: boolean;
  },
  category: NotificationCategory,
  definition: CategoryDefinition,
  prefs: NotificationPrefs,
): Channel[] {
  if (!definition.critical && prefs[category] === false) return [];
  if (recipient.audience !== "worker") {
    return recipient.hasEmail ? ["email"] : [];
  }
  const channels: Channel[] = [];
  if (recipient.hasPush) channels.push("push");
  else if (recipient.hasEmail) channels.push("email");
  if (recipient.canText && category === "urgent_work") channels.push("sms");
  return channels;
}

/** How long our team sees a message that couldn't be sent (Audit 04). */
export const UNSENT_DAYS = 7;

/** After each failed try, the minutes until the next; then hourly (Audit 04). */
const RETRY_MINUTES = [1, 5, 15, 60];

/**
 * When to try a message again after its `attempts` tries have failed, or
 * null once that's past when it stops being worth it: half an hour after
 * it was made for a call-out offer, a day for anything else.
 */
export function retryAt(
  message: { template: string; attempts: number; created_at: string },
  now: Date,
): Date | null {
  const step = Math.min(Math.max(message.attempts, 1), RETRY_MINUTES.length);
  const at = new Date(now.getTime() + RETRY_MINUTES[step - 1]! * 60_000);
  const worth = (message.template === "urgent_offer" ? 30 : 24 * 60) * 60_000;
  return at.getTime() <= Date.parse(message.created_at) + worth ? at : null;
}

function addDay(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/**
 * When quiet hours end, if `now` falls in them (brief §5: no non-urgent
 * messages overnight), or null. Times are local "HH:MM"; the same start
 * and end means no quiet hours.
 */
export function quietUntil(
  now: Date,
  quiet: { start: string; end: string },
  timeZone: string,
): Date | null {
  if (quiet.start === quiet.end) return null;
  const local = formatInTimeZone(now, timeZone, "HH:mm");
  const overnight = quiet.start > quiet.end;
  const inQuiet = overnight
    ? local >= quiet.start || local < quiet.end
    : local >= quiet.start && local < quiet.end;
  if (!inQuiet) return null;
  const today = formatInTimeZone(now, timeZone, "yyyy-MM-dd");
  const endDay = overnight && local >= quiet.start ? addDay(today) : today;
  return fromZonedTime(`${endDay}T${quiet.end}:00`, timeZone);
}
