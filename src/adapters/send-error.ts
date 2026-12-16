/**
 * A message a service didn't take. `temporary`: it was busy, down or slow,
 * so trying again later may work. Otherwise, like a bad address, it never
 * will (Audit 04).
 */
export class SendError extends Error {
  constructor(
    message: string,
    readonly temporary: boolean,
  ) {
    super(message);
    this.name = "SendError";
  }
}

/** Whether a service's status means trying again later may work. */
export function temporaryStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/**
 * Whether trying again may work: the service's own answer, or yes for
 * anything unexpected, like a dropped connection.
 */
export function mayPass(error: unknown): boolean {
  return error instanceof SendError ? error.temporary : true;
}
