/**
 * Hours our team looks over each day (Codex follow-up): a missed clock-out,
 * hours typed in rather than clocked, paid times more than an hour off the
 * roster, which is how a tap on the wrong day's booking shows up, and a
 * query our team settled, so both sides can be asked whether they heard.
 */

export type HoursToCheck = {
  status: string;
  /** The paid times. */
  start_at: string;
  finish_at: string;
  /** The clock-in (or confirmed arrival) and clock-out. */
  recorded_start: string | null;
  recorded_finish: string | null;
  /** Set when the business typed the hours in or changed them. */
  adjusted_at: string | null;
  /** Set when our team settled a query about them. */
  resolved_at: string | null;
};

const HOUR = 3_600_000;

/** What's worth a look, as short phrases; none when it went as rostered. */
export function hoursMarks(
  sheet: HoursToCheck,
  shift: { starts_at: string; ends_at: string },
): string[] {
  // Not worked, so only our team's decision matters.
  if (sheet.status === "rejected") return ["Settled by our team: not paid"];
  const off = (paid: string, rostered: string) =>
    Date.parse(paid) - Date.parse(rostered);
  const start = off(sheet.start_at, shift.starts_at);
  const finish = off(sheet.finish_at, shift.ends_at);
  return [
    sheet.recorded_start && !sheet.recorded_finish ? "No clock-out" : null,
    sheet.adjusted_at ? "Typed in by hand" : null,
    start > HOUR ? "Started more than an hour late" : null,
    start < -HOUR ? "Started more than an hour early" : null,
    finish > HOUR ? "Finished more than an hour late" : null,
    finish < -HOUR ? "Finished more than an hour early" : null,
    sheet.resolved_at ? "Settled by our team" : null,
  ].filter((mark) => mark !== null);
}
