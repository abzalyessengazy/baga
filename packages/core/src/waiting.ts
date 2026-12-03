/**
 * Trackings nobody comes back to (the owner, 3 Dec 2026; DECISIONS.md 2026-12-03 "Quiet trackings").
 *
 * A tracking's last sign of life is the latest of: its creation, the person's last visit, their last «Всё ещё ждёте?»
 * answer, and the last «цена дошла» / «ваша цена есть на …» message it got. After `quietDays` without one:
 *  - with Telegram or a confirmed email, the person is asked once «Всё ещё ждёте?» (keep / target = the 30-day low /
 *    not needed); not again for `askAgainDays`;
 *  - it goes dormant (its product drops to the schedule it would have without the tracking) when the person has no
 *    such channel, or was asked more than `answerDays` ago and did not answer.
 * A dormant tracking still alerts whenever a check sees the target, and is never deleted; any visit or answer wakes it.
 * The collector's SQL (apps/worker/src/collect.ts, notDormant / queueWaitingAsks) applies the same rule.
 */
export const WAITING = { quietDays: 30, askAgainDays: 60, answerDays: 7, secondBoughtAskDays: 7 } as const;

const DAY = 86_400_000;

export interface QuietTracking {
  createdAt: Date;
  lastSeenAt: Date | null;
  keptAt: Date | null;
  lastAlertAt: Date | null;
  askedAt: Date | null;
  /** Telegram or a confirmed email: «Всё ещё ждёте?» needs answer buttons. */
  canAsk: boolean;
}

export function lastSignOfLife(t: QuietTracking): Date {
  return new Date(Math.max(...[t.createdAt, t.lastSeenAt, t.keptAt, t.lastAlertAt].filter((d): d is Date => d !== null).map((d) => d.getTime())));
}

export function isQuiet(t: QuietTracking, now: Date): boolean {
  return now.getTime() - lastSignOfLife(t).getTime() > WAITING.quietDays * DAY;
}

export function waitingAskDue(t: QuietTracking, now: Date): boolean {
  return t.canAsk && isQuiet(t, now) && (t.askedAt === null || now.getTime() - t.askedAt.getTime() > WAITING.askAgainDays * DAY);
}

export function isDormant(t: QuietTracking, now: Date): boolean {
  if (!isQuiet(t, now)) return false;
  if (!t.canAsk) return true;
  return t.askedAt !== null && now.getTime() - t.askedAt.getTime() > WAITING.answerDays * DAY;
}

/** The «цель = мин. за месяц» button: only when that low is above the target (else the target was reachable). */
export function lowerTargetOffer(target: number | null, low30: number | null): number | null {
  return target !== null && low30 !== null && low30 > target ? low30 : null;
}
