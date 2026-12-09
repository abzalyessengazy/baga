import type postgres from "postgres";
import { isGiftListing } from "@baga/core";
import { weekMovers, type Mover } from "./movers";
import { cheaperThanKaspi, type CheaperThere } from "./stores";

/**
 * What BAĞA's Telegram channel posts (the owner, 9 Dec 2026), shared by the worker (the post) and the site (the weekly
 * post's table picture, /api/week-card), so the two always show the same products.
 */
export const CHANNEL = { minPct: 5, daily: 5, weekly: 3, weeklyTenge: 2, weeklyUp: 2, storesPer: 3 } as const;

type Pickable = { externalId: string; title: string; now: number };
/**
 * What goes into a post: no «+ подарок» bundles (a gift listing's price is not the product's, 6 Dec 2026), and one
 * colour of a model at the same price (9 Dec: two Galaxy A07S colours one under the other).
 */
export function pickForChannel<T extends Pickable>(ms: T[], n: number, skip: Set<string> = new Set()): T[] {
  const out: T[] = [], seen = new Set<string>();
  for (const m of ms) {
    if (out.length >= n) break;
    if (skip.has(m.externalId) || isGiftListing(m.title)) continue;
    const key = `${m.now}|${m.title.toLowerCase().split(/\s+/).slice(0, 4).join(" ")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(m);
  }
  return out;
}

export interface WeeklyChannel { pct: Mover[]; tenge: Mover[]; up: Mover[]; stores: CheaperThere[] }

/** Monday's post: the week's biggest drops in percent and in tenge, rises, and what is cheaper at other stores than on Kaspi. */
export async function weeklyChannelData(sql: postgres.Sql): Promise<WeeklyChannel> {
  const pct = pickForChannel(await weekMovers(sql, "down", 500, CHANNEL.minPct), CHANNEL.weekly);
  const tenge = pickForChannel(await weekMovers(sql, "down", 30, CHANNEL.minPct, "tenge"), CHANNEL.weeklyTenge, new Set(pct.map((m) => m.externalId)));
  const up = pickForChannel(await weekMovers(sql, "up", 30, CHANNEL.minPct), CHANNEL.weeklyUp);
  const stores = await cheaperThanKaspi(sql, CHANNEL.storesPer).catch(() => []);
  return { pct, tenge, up, stores };
}
