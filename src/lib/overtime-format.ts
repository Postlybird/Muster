import type { OvertimeNote } from "@/domain/overtime";

import { formatCents, formatHours } from "./format";

/** Overtime from a worker's other shifts, as src/server/overtime.ts works it out. */
export type OvertimeFacts = OvertimeNote;

/**
 * In plain words (owner, 02/11/2026), for the business before it books
 * ("would be"), after ("is"), or for the worker.
 */
export function overtimeLine(
  facts: OvertimeFacts,
  audience: "business" | "worker",
  when: "would be" | "is",
): string {
  const others = audience === "worker" ? "your" : "their";
  const extra =
    audience === "worker"
      ? `${formatCents(facts.extraPayCents)} more for you`
      : `${formatCents(facts.extraBillCents)} more, excluding GST`;
  const what =
    facts.minutes > 0
      ? `${formatHours(facts.minutes)} of this shift ${when} overtime`
      : // Not more overtime, but a later rate: Saturday's or overtime's.
        `this shift ${when} paid at a higher rate`;
  return `With ${others} other shifts with us that ${facts.reason} (${formatHours(facts.priorMinutes)}), ${what}: about ${extra}.`;
}
