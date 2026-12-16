import "server-only";

import { writeToOutbox } from "../outbox";
import type { EmailMessage, EmailSender } from "./types";

/**
 * Writes emails to the outbox. An address at a `.invalid` domain, which
 * can never exist, fails as the real service would, so tests can check
 * what happens when an email doesn't go.
 */
export class MockEmailSender implements EmailSender {
  readonly name = "mock";

  async send(message: EmailMessage) {
    if (/\.invalid$/i.test(message.to)) {
      throw new Error(`Couldn't deliver to ${message.to}`);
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
