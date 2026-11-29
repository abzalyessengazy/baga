/**
 * Target price presets on the coupon: "drops by 5–10%", "10–25%", "25% or more". A preset alerts as soon as the
 * drop enters its range, so the target is the current price minus the range's smaller percentage, rounded down
 * to a round number (never a smaller drop than promised).
 */
export const DROP_PRESETS = [
  { from: 5, to: 10 },
  { from: 10, to: 25 },
  { from: 25, to: null },
] as const;

/** The target price for a drop of at least `pct` percent from `current`. Null when nothing sensible is left. */
export function targetForDrop(current: number, pct: number): number | null {
  const raw = (current * (100 - pct)) / 100;
  const step = current >= 100_000 ? 1_000 : current >= 10_000 ? 100 : 10;
  const t = Math.floor(raw / step) * step;
  return t > 0 && t < current ? t : null;
}

/**
 * The deepest drop a target may ask for (the owner, 16 Nov 2026: «Покупатель 9563» set 6 ₸ on a 724 999 ₸ phone and
 * topped the board with 724 993 ₸ «хочет сэкономить»). A target below this share of today's price is refused, and
 * such targets set earlier do not count in any «хочет сэкономить» sum.
 */
export const MAX_DROP_PCT = 80;
/** The lowest target allowed for this price, rounded up to whole tenge. */
export const minTarget = (current: number): number => Math.ceil((current * (100 - MAX_DROP_PCT)) / 100);
export const targetTooLow = (current: number, target: number): boolean => target < minTarget(current);

/**
 * A target this product has really reached lately (audit 29 Nov 2026: the median target sat 13% below the price while
 * only one move in ten exceeds 5%, so 167 trackings got 10 alerts in a month). The lowest daily low of the last
 * `days` days before today, offered when it is at least `minDropPct` below the current price and not an absurd low.
 * An observed price, never a forecast.
 */
export function recentLowTarget(history: { day: string; price: number }[], current: number, today: string, days = 60, minDropPct = 2): { price: number; day: string } | null {
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
  let low: { price: number; day: string } | null = null;
  for (const h of history) if (h.day >= from && h.day < today && (!low || h.price < low.price)) low = { price: h.price, day: h.day };
  if (!low || low.price > current * (1 - minDropPct / 100) || targetTooLow(current, low.price)) return null;
  return low;
}
