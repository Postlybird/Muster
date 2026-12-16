import { describe, expect, it, vi } from "vitest";

import { SendError } from "../send-error";
import { ResendEmailSender } from "./resend";

const env = {
  RESEND_API_KEY: "re_test_key",
  EMAIL_FROM: "Shifta <hello@example.com>",
};

function fakeFetch(status: number, body: unknown) {
  return vi.fn(
    async () =>
      new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status,
      }),
  );
}

describe("ResendEmailSender", () => {
  it("needs a key and a sender", () => {
    expect(() => new ResendEmailSender({})).toThrow(
      /RESEND_API_KEY and EMAIL_FROM/,
    );
  });

  it("sends the message with its attachments, replies to support", async () => {
    const fetchImpl = fakeFetch(200, { id: "email_123" });
    const sender = new ResendEmailSender(env, fetchImpl);
    const result = await sender.send({
      to: "accounts@example.com",
      subject: "Tax invoice INV-1001",
      text: "Your invoice is attached.",
      tag: "invoice",
      attachments: [
        {
          filename: "INV-1001.pdf",
          contentType: "application/pdf",
          content: "JVBERi0=",
        },
      ],
    });
    expect(result).toEqual({ id: "email_123" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer re_test_key",
    });
    expect(JSON.parse(init.body as string)).toEqual({
      from: "Shifta <hello@example.com>",
      to: ["accounts@example.com"],
      reply_to: "hello@shifta.com.au",
      subject: "Tax invoice INV-1001",
      text: "Your invoice is attached.",
      tags: [{ name: "template", value: "invoice" }],
      attachments: [
        {
          filename: "INV-1001.pdf",
          content: "JVBERi0=",
          content_type: "application/pdf",
        },
      ],
    });
  });

  it("gives Resend the email's key, so a retry isn't sent twice (Codex re-check)", async () => {
    const fetchImpl = fakeFetch(200, { id: "email_123" });
    const sender = new ResendEmailSender(env, fetchImpl);
    const message = { to: "accounts@example.com", subject: "Hi", text: "Hi" };
    await sender.send({ ...message, idempotencyKey: "invoices/abc" });
    await sender.send(message);
    const headers = fetchImpl.mock.calls.map(
      (call) =>
        (call as unknown as [string, RequestInit])[1].headers as Record<
          string,
          string
        >,
    );
    expect(headers[0]).toMatchObject({ "Idempotency-Key": "invoices/abc" });
    expect(headers[1]).not.toHaveProperty("Idempotency-Key");
  });

  it("says why Resend refused, without the address", async () => {
    const sender = new ResendEmailSender(
      env,
      fakeFetch(422, { message: "The `to` field is invalid." }),
    );
    await expect(
      sender.send({ to: "nobody@example.com", subject: "Hi", text: "Hi" }),
    ).rejects.toThrow(/Resend didn't send the email \(422\)/);
    await expect(
      sender.send({ to: "nobody@example.com", subject: "Hi", text: "Hi" }),
    ).rejects.not.toThrow(/nobody@example\.com/);
  });

  it("says whether trying again later may work (Audit 04)", async () => {
    for (const [status, temporary] of [
      [429, true],
      [500, true],
      [503, true],
      [422, false],
      [403, false],
    ] as const) {
      const sender = new ResendEmailSender(env, fakeFetch(status, "{}"));
      const error = await sender
        .send({ to: "a@example.com", subject: "Hi", text: "Hi" })
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(SendError);
      expect((error as SendError).temporary).toBe(temporary);
    }
  });

  it("keeps under Resend's limit when a call-out emails many workers at once (Audit 04)", async () => {
    vi.useFakeTimers();
    try {
      // A stand-in Resend that refuses anything over 10 in a second.
      const taken: number[] = [];
      const fetchImpl = vi.fn(async () => {
        const now = Date.now();
        if (taken.filter((at) => at > now - 1000).length >= 10) {
          return new Response("{}", { status: 429 });
        }
        taken.push(now);
        return new Response(JSON.stringify({ id: "email_1" }), {
          status: 200,
        });
      });
      const sender = new ResendEmailSender(env, fetchImpl);
      const sends = Promise.allSettled(
        Array.from({ length: 30 }, (_, i) =>
          sender.send({ to: `w${i}@example.com`, subject: "Hi", text: "Hi" }),
        ),
      );
      await vi.runAllTimersAsync();
      const results = await sends;
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(30);
      expect(fetchImpl).toHaveBeenCalledTimes(30);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves a send for later rather than wait too long for its turn", async () => {
    vi.useFakeTimers();
    try {
      const sender = new ResendEmailSender(env, fakeFetch(200, { id: "e" }));
      const message = { to: "a@example.com", subject: "Hi", text: "Hi" };
      const first = sender.send(message);
      await vi.runAllTimersAsync();
      await first;
      await expect(
        sender.send(message, { maxWaitMs: 0 }),
      ).rejects.toMatchObject({ temporary: true });
    } finally {
      vi.useRealTimers();
    }
  });
});
