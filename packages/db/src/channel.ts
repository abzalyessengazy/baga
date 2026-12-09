import type postgres from "postgres";
import { isGiftListing } from "@baga/core";
import { weekMovers, type Mover } from "./movers";
import { cheaperThanKaspi, type CheaperThere } from "./stores";

/**
 * What BAĞA's Telegram channel posts (the owner, 9 Dec 2026): the selections behind the daily, Monday and Thursday posts.
 */
export const CHANNEL = { minPct: 5, daily: 5, weekly: 5, weeklyUp: 2, storesPer: 2 } as const;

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

export interface WeeklyChannel { pct: Mover[]; up: Mover[] }

/** Monday's post: the week's biggest drops in percent, and what went up. */
export async function weeklyChannelData(sql: postgres.Sql): Promise<WeeklyChannel> {
  const pct = pickForChannel(await weekMovers(sql, "down", 500, CHANNEL.minPct), CHANNEL.weekly);
  const up = pickForChannel(await weekMovers(sql, "up", 30, CHANNEL.minPct), CHANNEL.weeklyUp);
  return { pct, up };
}

/** Thursday's post: per store, what is cheaper there than on Kaspi now. */
export async function storesChannelData(sql: postgres.Sql): Promise<CheaperThere[]> {
  return cheaperThanKaspi(sql, CHANNEL.storesPer);
}
