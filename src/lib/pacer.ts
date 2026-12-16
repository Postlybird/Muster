/**
 * Spaces out calls to a service with a speed limit, within this server: at
 * most `perSecond` a second. A turn resolves true once it's due, or false,
 * without taking a turn, if it's more than `maxWaitMs` away.
 */
export function pacer(perSecond: number) {
  let next = 0;
  return async (maxWaitMs = Infinity): Promise<boolean> => {
    const now = Date.now();
    const at = Math.max(now, next);
    if (at - now > maxWaitMs) return false;
    next = at + 1000 / perSecond;
    if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
    return true;
  };
}
