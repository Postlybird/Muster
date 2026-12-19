import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SendError } from "@/adapters/send-error";

import {
  notify,
  notifyAdmins,
  notifyJobContact,
  sendDueNotifications,
} from "./notifications";

// A stand-in for the database, kept in memory: just enough of the query
// builder and claim_notifications() for sending messages (Audit 04).
type Row = Record<string, unknown>;
const { db, failures, sendEmail, sendText } = vi.hoisted(() => ({
  db: new Map<string, Row[]>(),
  /** Errors to answer with, once each, by "<table>.<action>". */
  failures: new Map<string, number>(),
  sendEmail: vi.fn(),
  sendText: vi.fn(),
}));

function valueAt(row: Row, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>((value, key) => (value as Row | null)?.[key], row);
}

function query(table: string) {
  const filters: ((row: Row) => boolean)[] = [];
  let action: "select" | "update" | "upsert" | "delete" = "select";
  let values: Row = {};
  let one = false;
  let limit = Infinity;
  const chain = {
    select: () => chain,
    update: (changes: Row) => {
      action = "update";
      values = changes;
      return chain;
    },
    upsert: (row: Row) => {
      action = "upsert";
      values = row;
      return chain;
    },
    delete: () => {
      action = "delete";
      return chain;
    },
    eq: (path: string, value: unknown) => {
      filters.push((row) => valueAt(row, path) === value);
      return chain;
    },
    is: (path: string, value: null) => {
      filters.push((row) => (valueAt(row, path) ?? null) === value);
      return chain;
    },
    in: (path: string, list: unknown[]) => {
      filters.push((row) => list.includes(valueAt(row, path)));
      return chain;
    },
    gt: (path: string, value: string) => {
      filters.push((row) => String(valueAt(row, path)) > value);
      return chain;
    },
    not: () => chain,
    order: () => chain,
    limit: (count: number) => {
      limit = count;
      return chain;
    },
    maybeSingle: () => {
      one = true;
      return chain;
    },
    then: (done: (value: { data: unknown; error: unknown }) => unknown) => {
      const key = `${table}.${action}`;
      if (failures.get(key)) {
        failures.set(key, failures.get(key)! - 1);
        return done({ data: null, error: { message: `${key} failed` } });
      }
      const rows = db.get(table) ?? [];
      if (action === "upsert") {
        const taken =
          values.dedupe_key &&
          rows.some((row) => row.dedupe_key === values.dedupe_key);
        if (taken) return done({ data: [], error: null });
        const row = newMessage(values);
        rows.push(row);
        db.set(table, rows);
        return done({ data: [{ id: row.id }], error: null });
      }
      const matching = rows
        .filter((row) => filters.every((test) => test(row)))
        .slice(0, limit);
      if (action === "update") {
        for (const row of matching) Object.assign(row, values);
      }
      if (action === "delete") {
        db.set(
          table,
          rows.filter((row) => !matching.includes(row)),
        );
      }
      return done({
        data: one ? (matching[0] ?? null) : matching.map((row) => ({ ...row })),
        error: null,
      });
    },
  };
  return chain;
}

let ids = 0;
function newMessage(values: Row): Row {
  return {
    id: `n${++ids}`,
    attempts: 0,
    claimed_until: null,
    sent_at: null,
    delivered_at: null,
    delivered_by: [],
    withdrawn_at: null,
    withdrawn_reason: null,
    gave_up_at: null,
    last_error: null,
    texted_at: null,
    read_at: null,
    created_at: new Date().toISOString(),
    shift_ids: [],
    dedupe_key: null,
    ...values,
  };
}

/** claim_notifications(), as the migration has it. */
function claim({
  p_ids,
  p_limit = 10,
}: {
  p_ids?: string[];
  p_limit?: number;
}) {
  const now = new Date().toISOString();
  const due = (db.get("notifications") ?? [])
    .filter(
      (row) =>
        row.sent_at === null &&
        String(row.send_after) <= now &&
        (row.claimed_until === null || String(row.claimed_until) <= now) &&
        (!p_ids || p_ids.includes(String(row.id))),
    )
    .toSorted(
      (a, b) =>
        Number(b.urgent) - Number(a.urgent) ||
        String(a.send_after).localeCompare(String(b.send_after)),
    )
    .slice(0, p_limit);
  for (const row of due) {
    row.claimed_until = new Date(Date.now() + 120_000).toISOString();
    row.attempts = Number(row.attempts) + 1;
  }
  return Promise.resolve({ data: due.map((row) => ({ ...row })), error: null });
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: query,
    rpc: (name: string, args: { p_ids?: string[]; p_limit?: number }) =>
      name === "claim_notifications"
        ? claim(args)
        : Promise.reject(new Error(`No ${name}`)),
  }),
}));
vi.mock("./settings", () => ({
  getAllSettings: async () => ({
    quiet_hours: { start: "21:00", end: "06:00" },
  }),
}));
vi.mock("./request", () => ({ requestOrigin: async () => "https://app.test" }));
vi.mock("@/adapters/email", () => ({
  getEmailSender: () => ({ name: "test", send: sendEmail }),
}));
vi.mock("@/adapters/sms", () => ({
  getSmsSender: () => ({ name: "test", send: sendText }),
  textsEnabled: () => true,
}));
vi.mock("@/adapters/push", () => ({
  getPushSender: () => ({ name: "test", send: vi.fn() }),
}));
vi.mock("@/adapters/app-push", () => ({ getAppPushSender: () => null }));

const WORKER = {
  id: "p1",
  email: "worker@example.com",
  phone: "+61412345678",
  notification_prefs: {},
  archived_at: null,
  workers: { home_state: "NSW" },
};

/** Ten in the morning in Sydney, outside quiet hours. */
const MORNING = new Date("2026-12-16T23:00:00Z");

function messages() {
  return db.get("notifications") ?? [];
}

/** Moves the clock on, then runs the job. */
async function jobAfter(seconds: number) {
  vi.setSystemTime(Date.now() + seconds * 1000);
  return sendDueNotifications();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(MORNING);
  db.clear();
  failures.clear();
  db.set("profiles", [{ ...WORKER }]);
  sendEmail.mockReset().mockResolvedValue({ id: "e" });
  sendText.mockReset().mockResolvedValue({ id: "t" });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("sending a message", () => {
  it("sends it straight away, once, with a key that stays the same", async () => {
    expect(await notify("activated", "p1", {}, {})).toBe(true);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0]![0]).toMatchObject({
      to: "worker@example.com",
      idempotencyKey: "notification/n1",
    });
    expect(messages()[0]).toMatchObject({
      attempts: 1,
      delivered_by: ["email"],
    });
    expect(messages()[0]!.sent_at).not.toBeNull();
    await jobAfter(600);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("tries a busy email service again a minute later, and sends it once", async () => {
    sendEmail.mockRejectedValueOnce(new SendError("Too many requests", true));
    await notify("activated", "p1", {}, {});
    expect(messages()[0]).toMatchObject({
      sent_at: null,
      attempts: 1,
      claimed_until: null,
      last_error: "email: Too many requests",
    });
    await jobAfter(30);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    await jobAfter(31);
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(messages()[0]).toMatchObject({
      attempts: 2,
      delivered_by: ["email"],
    });
    await jobAfter(3600);
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it("gives up at once on an address that can't work", async () => {
    sendEmail.mockRejectedValue(new SendError("No such address", false));
    await notify("activated", "p1", {}, {});
    expect(messages()[0]!.gave_up_at).not.toBeNull();
    expect(messages()[0]!.sent_at).not.toBeNull();
    await jobAfter(3600);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("stops trying a call-out offer after half an hour", async () => {
    db.set("shifts", [
      { id: "s1", status: "open", starts_at: "2026-12-17T03:00:00Z" },
    ]);
    sendEmail.mockRejectedValue(new SendError("Down", true));
    sendText.mockRejectedValue(new Error("Down"));
    await notify(
      "urgent_offer",
      "p1",
      { work: "Cleaner", suburb: "Ryde", when: "today", pay: "", how: "" },
      { shiftIds: ["s1"] },
    );
    // Tried again 1, 5 and 15 minutes later; the next would be past 30.
    for (const seconds of [60, 300, 900, 3600]) await jobAfter(seconds);
    expect(sendEmail).toHaveBeenCalledTimes(4);
    expect(sendText).toHaveBeenCalledTimes(1);
    expect(messages()[0]!.gave_up_at).not.toBeNull();
  });

  it("texts a call-out at most once, while the email is tried again", async () => {
    db.set("shifts", [
      { id: "s1", status: "open", starts_at: "2026-12-17T03:00:00Z" },
    ]);
    sendText.mockRejectedValueOnce(new Error("Twilio down"));
    sendEmail.mockRejectedValueOnce(new SendError("Busy", true));
    await notify(
      "urgent_offer",
      "p1",
      { work: "Cleaner", suburb: "Ryde", when: "today", pay: "", how: "" },
      { shiftIds: ["s1"] },
    );
    await jobAfter(61);
    expect(sendText).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(messages()[0]!.delivered_by).toEqual(["email"]);
  });

  it("tries a send cut off part-way again once its claim runs out, with the same key", async () => {
    // The email goes, but recording it fails.
    failures.set("notifications.update", 1);
    await notify("activated", "p1", {}, {});
    expect(messages()[0]!.sent_at).toBeNull();
    await jobAfter(60);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    await jobAfter(61);
    expect(sendEmail).toHaveBeenCalledTimes(2);
    // Resend drops the second: it has the first's key.
    expect(sendEmail.mock.calls[1]![0].idempotencyKey).toBe(
      sendEmail.mock.calls[0]![0].idempotencyKey,
    );
    expect(messages()[0]!.sent_at).not.toBeNull();
  });

  it("sends each message exactly once when the email service fails a third of the time", async () => {
    let calls = 0;
    const accepted = new Map<string, number>();
    sendEmail.mockImplementation(
      async (message: { idempotencyKey: string }) => {
        if (++calls % 3 === 0) throw new SendError("Busy", true);
        accepted.set(
          message.idempotencyKey,
          (accepted.get(message.idempotencyKey) ?? 0) + 1,
        );
        return { id: "e" };
      },
    );
    for (let i = 0; i < 30; i++) {
      await notify("activated", "p1", {}, { dedupeKey: `test:${i}` });
    }
    // Two hours: a message unlucky four times waits 1, 5, 15 and 60 minutes.
    for (let minute = 0; minute < 120; minute++) await jobAfter(60);
    expect(accepted.size).toBe(30);
    expect([...accepted.values()].every((count) => count === 1)).toBe(true);
    expect(messages().every((row) => row.delivered_at)).toBe(true);
  });
});

describe("a message that no longer applies when it's due", () => {
  /** A booking message held for quiet hours, about shift s1. */
  async function heldBookingMessage() {
    vi.setSystemTime(new Date("2026-12-16T11:00:00Z")); // 10 pm in Sydney
    db.set("shifts", [{ id: "s1", starts_at: "2026-12-18T22:00:00Z" }]);
    db.set("assignments", [
      {
        id: "a1",
        shift_id: "s1",
        status: "confirmed",
        workers: { profile_id: "p1" },
        shifts: { starts_at: "2026-12-18T22:00:00Z" },
      },
    ]);
    await notify(
      "booked",
      "p1",
      { work: "Cleaner", business: "Westside", suburb: "Ryde", shifts: "Fri" },
      { shiftIds: ["s1"] },
    );
    expect(sendEmail).not.toHaveBeenCalled();
  }

  it("is withdrawn once the booking is cancelled", async () => {
    await heldBookingMessage();
    db.get("assignments")![0]!.status = "cancelled_by_business";
    await jobAfter(9 * 3600);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(messages()[0]).toMatchObject({ withdrawn_reason: "booking_ended" });
  });

  it("goes in the morning while the booking stands", async () => {
    await heldBookingMessage();
    await jobAfter(9 * 3600);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("lists only the shifts still booked when it goes (Audit 05)", async () => {
    vi.setSystemTime(new Date("2026-12-16T11:00:00Z")); // 10 pm in Sydney
    const jobs = {
      categories: { name: "Cleaner" },
      businesses: { trading_name: "Westside", legal_name: "Westside Pty Ltd" },
      sites: { suburb: "Ryde", state: "NSW" },
    };
    // 9:00 am to 5:00 pm in Sydney on Saturday, and on Sunday.
    const shifts = [
      {
        id: "s1",
        starts_at: "2026-12-18T22:00:00Z",
        ends_at: "2026-12-19T06:00:00Z",
        jobs,
      },
      {
        id: "s2",
        starts_at: "2026-12-19T22:00:00Z",
        ends_at: "2026-12-20T06:00:00Z",
        jobs,
      },
    ];
    db.set("shifts", shifts);
    db.set(
      "assignments",
      shifts.map((shift) => ({
        id: `a-${shift.id}`,
        shift_id: shift.id,
        status: "confirmed",
        workers: { profile_id: "p1" },
        shifts: { starts_at: shift.starts_at },
      })),
    );
    await notify(
      "booked",
      "p1",
      {
        work: "Cleaner",
        business: "Westside",
        suburb: "Ryde",
        shifts: "2 shifts, Sat 19 Dec – Sun 20 Dec, 9:00 am – 5:00 pm",
      },
      { shiftIds: ["s1", "s2"] },
    );
    db.get("assignments")![1]!.status = "cancelled_by_worker";

    await jobAfter(9 * 3600);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const words =
      "You're booked: Cleaner for Westside in Ryde, Sat 19 Dec, 9:00 am – 5:00 pm.";
    expect(sendEmail.mock.calls[0]![0].text).toContain(words);
    // The app shows the same.
    expect(messages()[0]).toMatchObject({
      body: expect.stringContaining(words),
      shift_ids: ["s1"],
    });
  });

  it("is withdrawn when the call-out it offers has been filled", async () => {
    db.set("shifts", [
      { id: "s1", status: "filled", starts_at: "2026-12-17T03:00:00Z" },
    ]);
    await notify(
      "urgent_offer",
      "p1",
      { work: "Cleaner", suburb: "Ryde", when: "today", pay: "", how: "" },
      { shiftIds: ["s1"] },
    );
    expect(sendEmail).not.toHaveBeenCalled();
    expect(sendText).not.toHaveBeenCalled();
    expect(messages()[0]).toMatchObject({ withdrawn_reason: "offer_closed" });
  });

  // Codex re-check: a business's email held for quiet hours went out after
  // the job had changed.
  describe("a business's email about its job", () => {
    const BUSINESS = {
      ...WORKER,
      id: "p2",
      email: "owner@example.com",
      workers: null,
    };
    /** Job j1's two shifts, s1 and s2, as the check reads them. */
    function jobOf(
      shifts: { id: string; status: string; applications?: string[] }[],
    ) {
      const job = {
        status: "posted",
        shifts: shifts.map(({ id, status, applications = [] }, day) => ({
          id,
          status,
          starts_at: `2026-12-1${8 + day}T22:00:00Z`,
          applications: applications.map((state) => ({ status: state })),
        })),
      };
      db.set(
        "shifts",
        shifts.map(({ id }) => ({ id, job_id: "j1", jobs: job })),
      );
      return job;
    }
    const filled = () =>
      notify(
        "job_filled",
        "p2",
        { work: "Cleaner", site: "Ryde", start: "Sat 19 Dec at 9:00 am" },
        { dedupeKey: "job_filled:j1", shiftIds: ["s1"] },
      );

    beforeEach(() => {
      vi.setSystemTime(new Date("2026-12-16T11:00:00Z")); // 10 pm in Sydney
      db.set("profiles", [{ ...BUSINESS }]);
      db.set("jobs", [
        {
          id: "j1",
          first_applicant_emailed_at: "2026-12-16T11:00:00Z",
          filled_emailed_at: "2026-12-16T11:00:00Z",
        },
      ]);
    });

    it("says all booked only while every shift still is, and again once it is", async () => {
      const job = jobOf([
        { id: "s1", status: "filled" },
        { id: "s2", status: "filled" },
      ]);
      await filled();
      // A worker cancels Sunday's shift, which reopens, overnight.
      job.shifts[1]!.status = "open";
      await jobAfter(9 * 3600);
      expect(sendEmail).not.toHaveBeenCalled();
      expect(messages()[0]).toMatchObject({
        withdrawn_reason: "job_changed",
        dedupe_key: null,
      });
      expect(db.get("jobs")![0]!.filled_emailed_at).toBeNull();

      // Booked again, it goes, once.
      job.shifts[1]!.status = "filled";
      await filled();
      await filled();
      expect(sendEmail).toHaveBeenCalledTimes(1);
      expect(sendEmail.mock.calls[0]![0]).toMatchObject({
        to: "owner@example.com",
        subject: "All booked: Cleaner at Ryde",
      });
    });

    it("isn't sent when the shift it starts with won't go ahead", async () => {
      const job = jobOf([
        { id: "s1", status: "filled" },
        { id: "s2", status: "filled" },
      ]);
      await filled();
      job.shifts[0]!.status = "cancelled";
      await jobAfter(9 * 3600);
      expect(sendEmail).not.toHaveBeenCalled();
      expect(messages()[0]).toMatchObject({ withdrawn_reason: "job_changed" });
    });

    it("tells of a first applicant only while someone's still applied", async () => {
      const job = jobOf([
        { id: "s1", status: "open", applications: ["applied"] },
        { id: "s2", status: "open" },
      ]);
      const applicant = () =>
        notify(
          "first_applicant",
          "p2",
          { work: "Cleaner", site: "Ryde", shifts: "Sat 19 Dec – Sun 20 Dec" },
          { dedupeKey: "first_applicant:j1", shiftIds: ["s1", "s2"] },
        );
      await applicant();
      job.shifts[0]!.applications[0]!.status = "withdrawn";
      await jobAfter(9 * 3600);
      expect(sendEmail).not.toHaveBeenCalled();
      expect(messages()[0]).toMatchObject({ withdrawn_reason: "job_changed" });
      expect(db.get("jobs")![0]!.first_applicant_emailed_at).toBeNull();

      // The next to apply is the first the business hears of.
      job.shifts[1]!.applications.push({ status: "applied" });
      await applicant();
      expect(sendEmail).toHaveBeenCalledTimes(1);
    });
  });

  // Codex follow-up (71): nothing saved isn't "told".
  it("says nobody was told when their account is closed", async () => {
    db.get("profiles")![0]!.archived_at = "2026-12-16T12:00:00Z";
    expect(await notify("activated", "p1", {}, {})).toBe(false);
    expect(messages()).toEqual([]);
  });

  it("is withdrawn for someone who closed their account after it was made", async () => {
    vi.setSystemTime(new Date("2026-12-16T11:00:00Z")); // 10 pm, held
    await notify("activated", "p1", {}, {});
    db.get("profiles")![0]!.archived_at = "2026-12-16T12:00:00Z";
    await jobAfter(9 * 3600);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(messages()[0]).toMatchObject({ withdrawn_reason: "account_closed" });
  });
});

describe("telling our team", () => {
  beforeEach(() => {
    db.set("profiles", [{ ...WORKER, id: "a1", role: "admin", workers: null }]);
  });

  it("asks again when the database doesn't answer the first time", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(MORNING);
    failures.set("profiles.select", 2);
    const told = notifyAdmins("admin_business_submitted", {
      business: "Acme",
      abn: "51 824 753 556",
      owner: "Sam Lee",
    });
    await vi.runAllTimersAsync();
    expect(await told).toBe(true);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("says so, rather than telling nobody, when it never answers", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(MORNING);
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    failures.set("profiles.select", 3);
    const told = notifyAdmins("admin_business_submitted", {
      business: "Acme",
      abn: "51 824 753 556",
      owner: "Sam Lee",
    });
    await vi.runAllTimersAsync();
    expect(await told).toBe(false);
    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining("Couldn't find our team to tell"),
    );
    logged.mockRestore();
  });
});

// Codex follow-up (71): a business hears about its job from whoever looks
// after it now, not someone who has left.
describe("telling a business about its job", () => {
  const person = (id: string) => ({
    ...WORKER,
    id,
    email: `${id}@example.com`,
    workers: null,
  });
  const member = (profile_id: string, role: string, archived_at = null) => ({
    business_id: "b1",
    profile_id,
    role,
    archived_at,
  });
  const values = { worker: "Priya Patel", work: "Cleaner", site: "Ryde" };
  const job = { postedBy: "m1", businessId: "b1" };
  const recipients = () => messages().map((message) => message.profile_id);

  beforeEach(() => {
    db.set("profiles", ["m1", "o1", "o2", "s1"].map(person));
    db.set("business_users", [
      member("m1", "manager"),
      member("o1", "owner"),
      member("o2", "owner"),
      member("s1", "supervisor"),
    ]);
  });

  it("tells whoever posted it while they're on the team, with its own key", async () => {
    const told = await notifyJobContact("possible_no_show", job, values, {
      dedupeKey: "job:j1",
    });
    expect(told).toBe(true);
    expect(recipients()).toEqual(["m1"]);
    expect(messages()[0]!.dedupe_key).toBe("job:j1");
  });

  it("tells the owners once whoever posted it has left the team", async () => {
    db.get("business_users")![0]!.archived_at = "2026-12-15T00:00:00Z";
    const told = await notifyJobContact("possible_no_show", job, values, {
      dedupeKey: "job:j1",
    });
    expect(told).toBe(true);
    expect(recipients()).toEqual(["o1", "o2"]);
    expect(messages().map((message) => message.dedupe_key)).toEqual([
      "job:j1:o1",
      "job:j1:o2",
    ]);
    // Asked again, each still gets one.
    await notifyJobContact("possible_no_show", job, values, {
      dedupeKey: "job:j1",
    });
    expect(messages()).toHaveLength(2);
  });

  it("tells the owners when whoever posted it is now a supervisor", async () => {
    db.get("business_users")![0]!.role = "supervisor";
    await notifyJobContact("possible_no_show", job, values);
    expect(recipients()).toEqual(["o1", "o2"]);
  });

  it("says nobody was told when there's nobody left to tell", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    db.set("business_users", []);
    expect(await notifyJobContact("possible_no_show", job, values)).toBe(false);
    expect(messages()).toEqual([]);
    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining("Nobody at business b1"),
    );
    logged.mockRestore();
  });

  it("doesn't send an owner a second copy when another owner leaves before theirs goes", async () => {
    vi.setSystemTime(new Date("2026-12-16T11:00:00Z")); // 10 pm, held
    db.get("business_users")![0]!.archived_at = "2026-12-15T00:00:00Z";
    const told = await notifyJobContact("query_settled_business", job, {
      worker: "Priya Patel",
      day: "Wed 16 Dec",
      site: "Ryde",
      outcome: "the hours are 7:00 am to 2:30 pm",
      resolution: "Checked with the supervisor.",
    });
    expect(told).toBe(true);
    expect(recipients()).toEqual(["o1", "o2"]);

    // One owner leaves overnight: theirs isn't sent, and the other owner
    // gets only their own.
    db.get("business_users")![1]!.archived_at = MORNING.toISOString();
    await jobAfter(9 * 3600);
    expect(
      sendEmail.mock.calls.map(([email]) => (email as { to: string }).to),
    ).toEqual(["o2@example.com"]);
    expect(messages()).toHaveLength(2);
    expect(messages()[0]).toMatchObject({
      profile_id: "o1",
      withdrawn_reason: "left_business",
    });
  });

  // Codex's review of the follow-up (73): a message that waits, here for
  // quiet hours, is checked again as it goes, as the team can change.
  describe("when whoever it's for has changed by the time it goes", () => {
    const settled = {
      worker: "Priya Patel",
      day: "Wed 16 Dec",
      site: "Ryde",
      outcome: "the hours are 7:00 am to 2:30 pm",
      resolution: "Checked with the supervisor.",
    };
    const emailedTo = () =>
      sendEmail.mock.calls.map(([email]) => (email as { to: string }).to);

    beforeEach(async () => {
      vi.setSystemTime(new Date("2026-12-16T11:00:00Z")); // 10 pm, held
      const told = await notifyJobContact(
        "query_settled_business",
        job,
        settled,
        { dedupeKey: "settled:t1" },
      );
      expect(told).toBe(true);
      expect(messages()[0]).toMatchObject({
        profile_id: "m1",
        business_id: "b1",
      });
    });

    it("goes to them while they're still a manager there", async () => {
      await jobAfter(9 * 3600);
      expect(emailedTo()).toEqual(["m1@example.com"]);
    });

    it.each([
      [
        "they've left the team",
        () =>
          (db.get("business_users")![0]!.archived_at = MORNING.toISOString()),
        "left_business",
      ],
      [
        "they're now a supervisor",
        () => (db.get("business_users")![0]!.role = "supervisor"),
        "left_business",
      ],
      [
        "they've closed their account",
        () => (db.get("profiles")![0]!.archived_at = MORNING.toISOString()),
        "account_closed",
      ],
    ])("goes to the owners instead when %s", async (_, change, reason) => {
      change();
      await jobAfter(9 * 3600);
      expect(emailedTo()).toEqual(["o1@example.com", "o2@example.com"]);
      expect(messages()[0]).toMatchObject({ withdrawn_reason: reason });
      expect(messages().slice(1)).toMatchObject([
        {
          profile_id: "o1",
          dedupe_key: "settled:t1:o1",
          title: messages()[0]!.title,
        },
        {
          profile_id: "o2",
          dedupe_key: "settled:t1:o2",
          title: messages()[0]!.title,
        },
      ]);
      // Run again, nothing more goes.
      await jobAfter(3600);
      expect(sendEmail).toHaveBeenCalledTimes(2);
    });

    it("tries again later, rather than taking a team it couldn't check as gone", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      failures.set("business_users.select", 1);
      await jobAfter(9 * 3600);
      expect(sendEmail).not.toHaveBeenCalled();
      expect(messages()).toHaveLength(1);
      await jobAfter(180); // Its claim has run out.
      expect(emailedTo()).toEqual(["m1@example.com"]);
      logged.mockRestore();
    });
  });
});
