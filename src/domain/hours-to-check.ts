/**
 * Hours our team looks over each day (Codex follow-up): a missed clock-out,
 * hours typed in rather than clocked, and paid times more than an hour off
 * the roster, which is how a tap on the wrong day's booking shows up.
 */

export type HoursToCheck = {
  /** The paid times. */
  start_at: string;
  finish_at: string;
  /** The clock-in (or confirmed arrival) and clock-out. */
  recorded_start: string | null;
  recorded_finish: string | null;
  /** Set when the business (or our team) typed the hours in. */
  adjusted_at: string | null;
};

const HOUR = 3_600_000;

/** What's worth a look, as short phrases; none when it went as rostered. */
export function hoursMarks(
  sheet: HoursToCheck,
  shift: { starts_at: string; ends_at: string },
): string[] {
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
  ].filter((mark) => mark !== null);
}
