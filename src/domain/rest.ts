/**
 * Rest between a worker's shifts (owner, 16/12/2026): at least the
 * rest_between_shifts_hours setting (10) from the end of one shift to the
 * start of the next, whoever they're for, as the awards can owe a higher
 * rate until a worker has had their break. Shifts closer than that aren't
 * offered (src/domain/eligibility.ts) or booked (book_worker() in the
 * database); when the hours worked leave less, our team is told.
 */

export type Span = { start: Date; end: Date };

/** Minutes off between two shifts, whichever is first; negative when they overlap. */
export function minutesOff(a: Span, b: Span): number {
  return (
    Math.max(
      a.start.getTime() - b.end.getTime(),
      b.start.getTime() - a.end.getTime(),
    ) / 60_000
  );
}

/** The other shifts that leave less than the rest before or after this one. */
export function tooClose<T extends Span>(
  shift: Span,
  others: readonly T[],
  restMinutes: number,
): T[] {
  if (restMinutes <= 0) return [];
  return others.filter((other) => minutesOff(shift, other) < restMinutes);
}

/** A booking's hours: the timesheet's once worked, else the roster. */
export type BookedSpan = Span & { assignmentId: string };

export type ShortRest = {
  earlier: BookedSpan;
  later: BookedSpan;
  minutesOff: number;
};

/**
 * Where the hours of some of a worker's bookings leave less than the rest
 * from another of theirs (`all`, which may include them), once for each
 * later booking: the one owed the higher rate.
 */
export function shortRests(
  these: readonly BookedSpan[],
  all: readonly BookedSpan[],
  restMinutes: number,
): ShortRest[] {
  const found = new Map<string, ShortRest>();
  for (const booking of these) {
    const others = all.filter((o) => o.assignmentId !== booking.assignmentId);
    for (const other of tooClose(booking, others, restMinutes)) {
      const [earlier, later] =
        booking.start <= other.start ? [booking, other] : [other, booking];
      const off = minutesOff(earlier, later);
      const seen = found.get(later.assignmentId);
      if (!seen || off < seen.minutesOff) {
        found.set(later.assignmentId, { earlier, later, minutesOff: off });
      }
    }
  }
  return [...found.values()];
}
