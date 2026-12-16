import { beforeEach, describe, expect, it, vi } from "vitest";

import { sendDueNotifications } from "./notifications";

// A stand-in for the database: each query answers with what the test set
// for "<table>.<select|update>".
type Answer = { data?: unknown; error?: unknown };
const { answers, sendEmail } = vi.hoisted(() => ({
  answers: new Map<string, Answer>(),
  sendEmail: vi.fn(),
}));

function table(name: string) {
  let query = "";
  const chain = {
    select: () => {
      query ||= `${name}.select`;
      return chain;
    },
    update: () => {
      query = `${name}.update`;
      return chain;
    },
    eq: () => chain,
    is: () => chain,
    lte: () => chain,
    order: () => chain,
    limit: () => chain,
    then: (done: (value: Answer) => unknown) =>
      done({ data: null, error: null, ...answers.get(query) }),
  };
  return chain;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: table }),
}));
vi.mock("@/adapters/email", () => ({
  getEmailSender: () => ({ send: sendEmail }),
}));
vi.mock("@/adapters/sms", () => ({
  getSmsSender: () => null,
  textsEnabled: () => false,
}));
vi.mock("@/adapters/app-push", () => ({ getAppPushSender: () => null }));

/** A message due now, by email, to someone in the state given. */
function dueMessage(person: { archived_at: string | null }) {
  answers.set("notifications.select", { data: [{ id: "n1" }] });
  answers.set("notifications.update", {
    data: [
      {
        id: "n1",
        profile_id: "p1",
        template: "booked",
        title: "You're booked",
        body: "You're booked",
        message: "You're booked for Tuesday.",
        url: null,
        channels: ["email"],
        urgent: false,
        profiles: { email: "worker@example.com", phone: null, ...person },
      },
    ],
  });
}

beforeEach(() => {
  answers.clear();
  sendEmail.mockReset();
});

describe("the notifications job", () => {
  it("sends a message that's due", async () => {
    dueMessage({ archived_at: null });
    await sendDueNotifications();
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "worker@example.com" }),
    );
  });

  it("sends nothing to someone who closed their account after it was made", async () => {
    dueMessage({ archived_at: "2026-12-16T01:00:00Z" });
    await sendDueNotifications();
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
