import { formatInTimeZone } from "date-fns-tz";

import { getPayrollExporter } from "@/adapters/payroll";
import { formatCalendarDate, TIME_ZONE } from "@/lib/format";
import { payrollLines } from "@/lib/pay-runs";
import { allRows } from "@/lib/supabase/all-rows";
import { createClient } from "@/lib/supabase/server";
import { logAccess } from "@/server/audit";

/**
 * The run's payroll file (brief §4.8) for the payroll provider's timesheet
 * import. Only admins can read a run's lines (row level security). It holds
 * every worker's pay for the week, so each download is logged first (brief
 * §4.9), and the file isn't sent if it can't be. It's every line the run
 * saved or no file (Codex audit 02): a line left out is a worker unpaid.
 */
export async function GET(
  _request: Request,
  { params }: RouteContext<"/admin/pay-runs/[id]/payroll">,
) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return new Response("Sign in first.", { status: 401 });
  const { data: run } = await supabase
    .from("pay_runs")
    .select("period_start, period_end, line_count, catch_up, created_at")
    .eq("id", id)
    .maybeSingle();
  if (!run) return new Response("No such pay run.", { status: 404 });
  const rows = await allRows("the run's lines", (from, to) =>
    supabase
      .from("pay_run_lines")
      .select(
        "kind, work_date, start_at, finish_at, break_minutes, hours, work_type, site_name, allowance_cents, pay_cents, workers(legal_first_name, legal_last_name, payroll_employee_id), businesses(legal_name, trading_name), assignments(shifts(jobs(sites(state)))), timesheets(timesheet_costs(cost, pay_cents))",
      )
      .eq("pay_run_id", id)
      .order("id")
      .range(from, to),
  ).catch(() => null);
  if (rows?.length !== run.line_count) {
    return new Response(
      "Couldn't load all of the run's lines, so the file wasn't made. Try again in a moment.",
      { status: 502 },
    );
  }
  // Allowances come from the hours' costing, which can't change once paid
  // (timesheet_costs_guard()). One that doesn't match what the run paid
  // means something's wrong, so no file (Codex re-check).
  if (
    rows.some(
      (row) =>
        row.kind === "hours" &&
        row.timesheets?.timesheet_costs?.pay_cents !== row.pay_cents,
    )
  ) {
    return new Response(
      "Some hours were costed again after this run was issued, so the file wasn't made: its allowances might not match what the run paid.",
      { status: 409 },
    );
  }
  const logged = await logAccess("export_payroll", "pay_runs", id, null, {
    week: `${formatCalendarDate(run.period_start)} to ${formatCalendarDate(run.period_end)}`,
    ...(run.catch_up ? { run: "catch-up" } : {}),
  });
  if (!logged) {
    return new Response(
      "We couldn't record the download, so the file wasn't sent. Try again in a moment.",
      { status: 503 },
    );
  }
  const lines = payrollLines(rows).sort(
    (a, b) =>
      a.workerName.localeCompare(b.workerName) ||
      a.date.localeCompare(b.date) ||
      a.start.localeCompare(b.start),
  );
  // A catch-up's file is named apart from the week's (Audit 05).
  const file = getPayrollExporter().export(
    lines,
    `${run.period_start}_${run.period_end}${run.catch_up ? `_catch-up-${formatInTimeZone(new Date(run.created_at), TIME_ZONE, "yyyy-MM-dd-HHmm")}` : ""}`,
  );
  return new Response(file.body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file.filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
