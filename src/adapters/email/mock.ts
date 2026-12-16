import "server-only";

import { writeToOutbox } from "../outbox";
import { SendError } from "../send-error";
import type { EmailMessage, EmailSender } from "./types";

/**
 * Writes emails to the outbox. An address at a `.invalid` domain, which
 * can never exist, fails as the real service would, so tests can check
 * what happens when an email doesn't go: for good, or at `busy.invalid`
 * as a busy service would (try again later).
 */
export class MockEmailSender implements EmailSender {
  readonly name = "mock";

  async send(message: EmailMessage) {
    if (/@busy\.invalid$/i.test(message.to)) {
      throw new SendError("The email service is busy", true);
    }
    if (/\.invalid$/i.test(message.to)) {
      throw new SendError(`Couldn't deliver to ${message.to}`, false);
    }
    return writeToOutbox({
      channel: "email",
      recipient: message.to,
      subject: message.subject,
      body: message.text,
      meta: {
        tag: message.tag,
        attachments: message.attachments?.map((a) => a.filename) ?? [],
      },
    });
  }
}
