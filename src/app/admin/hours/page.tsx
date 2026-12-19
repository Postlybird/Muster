import { ClockAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status/status-badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { hoursMarks } from "@/domain/hours-to-check";
import { requireAdmin } from "@/lib/auth";
import { formatDayShort, formatTime, zoneNote, zoneOf } from "@/lib/format";
import { businessTimesheetStatuses } from "@/lib/statuses";
import { allRows } from "@/lib/supabase/all-rows";
import { createClient } from "@/lib/supabase/server";
import { hoursLabel, workerName } from "@/lib/timesheet-format";

export const metadata: Metadata = { title: "Hours to check" };

const DAYS = 7;

/**
 * The last week's hours worth a second look, for our team's daily check
 * (Codex follow-up): no clock-out, typed in by hand, or paid more than an
 * hour off the roster (`hoursMarks()`). Queried hours are in Queues.
 */
export default async function HoursToCheckPage() {
  await requireAdmin();
  const supabase = await createClient();
  const now = new Date();
  const since = new Date(now.getTime() - DAYS * 86_400_000).toISOString();
  const sheets = await allRows("hours", (from, to) =>
    supabase
      .from("timesheets")
      .select(
        "id, status, start_at, finish_at, break_minutes, recorded_start, recorded_finish, adjusted_at, workers(preferred_name, legal_first_name, legal_last_name), jobs(sites(state), businesses(trading_name, legal_name)), assignments(shifts(starts_at, ends_at))",
      )
      .gte("start_at", since)
      .not("status", "in", "(disputed,rejected)")
      .order("start_at", { ascending: false })
      .order("id")
      .range(from, to),
  );
  const marked = sheets.flatMap((sheet) => {
    const shift = sheet.assignments?.shifts;
    const marks = shift ? hoursMarks(sheet, shift) : [];
    return shift && marks.length ? [{ sheet, shift, marks }] : [];
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Hours to check"
        description={`Hours from the last ${DAYS} days with no clock-out, typed in by hand, or more than an hour off the roster. Look over them each day. Queried hours are in Queues.`}
      />
      <p className="max-w-3xl text-sm">
        If some look wrong, ring the business. Until it approves them, it can
        change them or query them with us; once they&apos;re approved, the
        worker can query them. Either way, the query comes to Queues for you to
        settle.
      </p>
      {marked.length ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Worker</TableHead>
              <TableHead>Rostered</TableHead>
              <TableHead>Paid</TableHead>
              <TableHead>To check</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {marked.map(({ sheet, shift, marks }) => {
              const zone = zoneOf(sheet.jobs?.sites?.state);
              const day = formatDayShort(shift.starts_at, zone);
              const name = sheet.workers ? workerName(sheet.workers) : "Worker";
              return (
                <TableRow key={sheet.id}>
                  <TableCell className="whitespace-nowrap">
                    <Link
                      href={`/admin/timesheets/${sheet.id}`}
                      aria-label={`${name}, ${day}`}
                      className="font-medium underline underline-offset-4"
                    >
                      {name}
                    </Link>
                    <span className="block text-xs text-muted-foreground">
                      {sheet.jobs?.businesses?.trading_name ??
                        sheet.jobs?.businesses?.legal_name}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {day}, {formatTime(shift.starts_at, zone)} –{" "}
                    {formatTime(shift.ends_at, zone)}
                    {zoneNote(zone)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {hoursLabel(sheet, zone)}
                  </TableCell>
                  <TableCell className="min-w-44">
                    <ul className="space-y-1">
                      {marks.map((mark) => (
                        <li key={mark}>{mark}</li>
                      ))}
                    </ul>
                  </TableCell>
                  <TableCell>
                    <StatusBadge
                      status={businessTimesheetStatuses[sheet.status]}
                    />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      ) : (
        <EmptyState
          icon={ClockAlert}
          title="Nothing to check"
          description={`Nothing from the last ${DAYS} days needs a second look.`}
        />
      )}
    </div>
  );
}
