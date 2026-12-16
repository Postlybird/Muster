export type EmailAttachment = {
  filename: string;
  contentType: string;
  /** Base64-encoded file contents. */
  content: string;
};

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** For grouping and searching, e.g. "invoice", "reminder". */
  tag?: string;
  attachments?: EmailAttachment[];
  /**
   * The same for every attempt at one email (like "invoice/<id>"): the
   * provider sends it once however many times it's asked, within its time
   * (Resend: 24 hours), so a retry after a send that worked but wasn't
   * recorded doesn't send it again (Codex re-check).
   */
  idempotencyKey?: string;
};

/**
 * Sends email (summaries, invoices). Real provider: Resend (brief §8). A
 * send that fails throws, a `SendError` saying whether trying again later
 * may work. `maxWaitMs`: how long it may wait for the service's speed
 * limit before giving up for now (temporarily).
 */
export interface EmailSender {
  readonly name: string;
  send(
    message: EmailMessage,
    options?: { maxWaitMs?: number },
  ): Promise<{ id: string }>;
}
