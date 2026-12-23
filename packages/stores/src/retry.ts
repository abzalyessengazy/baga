/**
 * A store's Retry-After header in seconds: a number of seconds or an HTTP date (RFC 9110). Null when absent or not
 * readable. Used only to honour a 429's own «come back after N seconds» once a day (the owner, 23 Dec 2026).
 */
export function parseRetryAfter(header: string | null | undefined, now = new Date()): number | null {
  const v = header?.trim();
  if (!v) return null;
  if (/^\d+$/.test(v)) return Number(v);
  const at = Date.parse(v);
  return Number.isNaN(at) ? null : Math.max(0, Math.round((at - now.getTime()) / 1000));
}

/** The error message's tail for a refusal: «, retry-after 3600 s» (read back by the store run, see stores.ts). */
export const retryNote = (status: number, sec: number | null) => (status === 429 && sec !== null ? `, retry-after ${sec} s` : "");
