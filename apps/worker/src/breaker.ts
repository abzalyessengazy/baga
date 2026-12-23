/**
 * Stops a run when Kaspi starts refusing us, so we never hammer a site that is pushing back. The first 403/429
 * stops it (CLAUDE.md rule 6), from any request: a check, a re-check or an alert confirmation.
 * Responses we could not read (`unreadable`) are our parser's problem, not Kaspi refusing: they only stop the run
 * when most products fail that way, which means Kaspi changed its format and every further request is wasted.
 */
export class CircuitBreaker {
  checked = 0;
  failed = 0;
  blocked = 0;
  unreadable = 0;
  /** The first failure's error, kept for the stop reason (18 Dec 2026: «failure share 100% over 10 checks» said nothing of why). */
  firstError: string | null = null;
  /** The first 403/429's error (its status and any Retry-After; the owner, 23 Dec 2026). */
  blockError: string | null = null;
  constructor(private maxFailShare = 0.2, private minSample = 10, private maxBlocked = 1, private maxUnreadableShare = 0.5, private minUnreadableSample = 20) {}
  record(ok: boolean, blocking = false, unreadable = false, error?: unknown) {
    this.checked++;
    if (!ok) this.failed++;
    if (!ok && error !== undefined && this.firstError === null) this.firstError = String(error).replace(/\s+/g, " ").slice(0, 160);
    if (blocking && error !== undefined && this.blockError === null) this.blockError = String(error).replace(/\s+/g, " ").slice(0, 240);
    if (blocking) this.blocked++;
    if (!ok && unreadable) this.unreadable++;
  }
  /** A response that refused us outside a counted check (an alert confirmation): stops the run, adds no check. */
  blockedOnce() {
    this.blocked++;
  }
  get openReason(): string | null {
    if (this.blocked >= this.maxBlocked) return `blocked: ${this.blocked} response(s) were 403/429${this.blockError ? ` (first: ${this.blockError})` : ""}`;
    const otherFailed = this.failed - this.unreadable;
    if (this.checked >= this.minSample && otherFailed / this.checked > this.maxFailShare)
      return `failure share ${(100 * otherFailed / this.checked).toFixed(0)}% over ${this.checked} checks${this.first()}`;
    if (this.checked >= this.minUnreadableSample && this.unreadable / this.checked > this.maxUnreadableShare)
      return `unreadable share ${(100 * this.unreadable / this.checked).toFixed(0)}% over ${this.checked} checks: Kaspi's format may have changed${this.first()}`;
    return null;
  }
  private first(): string {
    return this.firstError ? ` (first: ${this.firstError})` : "";
  }
}

/**
 * The city checks' own stop (the owner, 29 Nov 2026: Kaspi refused 10 city requests in a row with 405 and the
 * failure share stopped the whole run, so no Almaty product was checked). A failed city request no longer counts
 * against the run; after `maxFailed` failures that are more than half of this run's city requests, city checks stop
 * for the run and the product checks go on. A 403/429 still goes to the run's breaker and stops everything (rule 6).
 */
export class CityBreaker {
  tried = 0;
  failed = 0;
  constructor(private maxFailed = 5) {}
  record(ok: boolean) {
    this.tried++;
    if (!ok) this.failed++;
  }
  get stopped(): boolean {
    return this.failed >= this.maxFailed && this.failed / this.tried > 0.5;
  }
}

/**
 * When a store block's 429 asked us to come back: its Retry-After, read from the run's stop reason, if it was at most
 * `maxSec` (the owner, 23 Dec 2026). Null for a 403, a 429 without Retry-After or a longer wait.
 */
export function retryAfterTime(reason: string, at: Date, maxSec: number): Date | null {
  const m = /answered 429 .*retry-after (\d+) s/.exec(reason);
  if (!m) return null;
  const sec = Number(m[1]);
  return sec <= maxSec ? new Date(at.getTime() + sec * 1000) : null;
}
