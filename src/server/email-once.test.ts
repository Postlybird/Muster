import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { emailOnce } from "./email-once";

// A stand-in for the database: every update is kept, and recording the
// email fails as many times as `recordFailures` says.
const updates: Record<string, unknown>[] = [];
let recordFailures = 0;

const admin = {
  from: () => {
    let values: Record<string, unknown> = {};
    const chain = {
      update: (changes: Record<string, unknown>) => {
        values = changes;
        updates.push(changes);
        return chain;
      },
      eq: () => chain,
      is: () => chain,
      or: () => chain,
      select: () => chain,
      then: (done: (value: { data: unknown; error: unknown }) => unknown) => {
        if ("emailed_at" in values && recordFailures > 0) {
          recordFailures--;
          return done({ data: null, error: { message: "timed out" } });
        }
        return done({ data: [{ id: "i1" }], error: null });
      },
    };
    return chain;
  },
} as unknown as Parameters<typeof emailOnce>[0];

const send = vi.fn();

async function emailInvoice() {
  const result = emailOnce(
    admin,
    "invoices",
    "i1",
    "accounts@example.com",
    send,
  );
  await vi.runAllTimersAsync();
  return result;
}

beforeEach(() => {
  vi.useFakeTimers();
  updates.length = 0;
  recordFailures = 0;
  send.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

const released = { email_claimed_at: null };

describe("emailing an invoice once", () => {
  it("records an email that went, asking again if the database doesn't answer (Audit 05)", async () => {
    recordFailures = 2;
    expect(await emailInvoice()).toBe(true);
    expect(send).toHaveBeenCalledExactlyOnceWith("invoices/i1");
    const recorded = updates.filter((update) => "emailed_at" in update);
    expect(recorded).toHaveLength(3);
    expect(updates).not.toContainEqual(released);
  });

  it("keeps the claim when it can't record it, so it isn't sent again for a while", async () => {
    recordFailures = 5;
    expect(await emailInvoice()).toBe(true);
    expect(updates.filter((update) => "emailed_at" in update)).toHaveLength(3);
    expect(updates).not.toContainEqual(released);
  });

  it("lets the claim go and records nothing when it shouldn't go after all (Codex re-check)", async () => {
    send.mockResolvedValue("skip");
    expect(await emailInvoice()).toBe(false);
    expect(updates.filter((update) => "emailed_at" in update)).toHaveLength(0);
    expect(updates.at(-1)).toEqual(released);
  });

  it("lets the claim go when the email doesn't go, for the next attempt", async () => {
    send.mockRejectedValue(new Error("The email service is down"));
    await expect(
      emailOnce(admin, "invoices", "i1", "accounts@example.com", send),
    ).rejects.toThrow("The email service is down");
    expect(updates.at(-1)).toEqual(released);
  });
});
