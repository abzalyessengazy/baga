import type postgres from "postgres";
import { isGiftListing } from "@baga/core";
import { weekMovers, type Mover } from "./movers";
import { cheaperThanKaspi, type CheaperThere } from "./stores";

/**
 * What BAĞA's Telegram channel posts (the owner, 9 Dec 2026): the selections behind the daily, Monday and Thursday posts.
 */
export const CHANNEL = {
  minPct: 5, daily: 5, weekly: 5, weeklyUp: 2, storesPer: 2,
  /**
   * Variety (the owner, 9 Dec 2026: «all monitors … I don't want to see 5 monitors in any post»): one product per
   * category; a second only for a drop of `bigPct` or more, never a third.
   */
  perCategory: 1, perCategoryBig: 2, bigPct: 30,
  /**
   * «Дешевле, чем на Kaspi» only where Kaspi's price is a market price: at least this many sellers (10 Dec 2026: an
   * iPhone 16 Pro Max «899 980 ₸ on Kaspi» was one reseller's listing, 1 seller; a 129 999 ₸ monitor had 2).
   */
  storesMinKaspiSellers: 3,
} as const;

type Pickable = { externalId: string; title: string; now: number; pct?: number; category?: string | null };
/**
 * What goes into a post: no «+ подарок» bundles (a gift listing's price is not the product's, 6 Dec 2026), and one
 * colour of a model at the same price (9 Dec: two Galaxy A07S colours one under the other).
 */
export function pickForChannel<T extends Pickable>(ms: T[], n: number, skip: Set<string> = new Set(), cats: Map<string, number> = new Map()): T[] {
  const out: T[] = [], seen = new Set<string>();
  for (const m of ms) {
    if (out.length >= n) break;
    if (skip.has(m.externalId) || isGiftListing(m.title)) continue;
    const key = `${m.now}|${m.title.toLowerCase().split(/\s+/).slice(0, 4).join(" ")}`;
    if (seen.has(key)) continue;
    // One a category; a second only for a big drop (CHANNEL.bigPct), never a third. `cats` is shared across a post's lists.
    const cat = m.category ?? `#${m.externalId}`, had = cats.get(cat) ?? 0;
    const big = Math.abs(m.pct ?? 0) >= CHANNEL.bigPct;
    if (had >= CHANNEL.perCategoryBig || (had >= CHANNEL.perCategory && !big)) continue;
    cats.set(cat, had + 1);
    seen.add(key);
    out.push(m);
  }
  return out;
}

export interface WeeklyChannel { pct: Mover[]; up: Mover[] }

/** Monday's post: the week's biggest drops in percent, and what went up. */
export async function weeklyChannelData(sql: postgres.Sql): Promise<WeeklyChannel> {
  const pct = pickForChannel(await weekMovers(sql, "down", 500, CHANNEL.minPct), CHANNEL.weekly);
  const up = pickForChannel(await weekMovers(sql, "up", 100, CHANNEL.minPct), CHANNEL.weeklyUp);
  return { pct, up };
}

/**
 * Thursday's post: per store, what is cheaper there than on Kaspi now, CHANNEL.storesPer a store at most. A product
 * cheaper at two stores is listed once, at the store with the bigger saving (9 Dec: one MSI monitor at Halyk and at
 * Technodom); the category rule holds across the whole post.
 */
export async function storesChannelData(sql: postgres.Sql): Promise<CheaperThere[]> {
  const all = await cheaperThanKaspi(sql, 30, 3, 5_000, CHANNEL.storesMinKaspiSellers);
  const best = new Map<string, CheaperThere>();
  for (const r of all) {
    const b = best.get(r.externalId);
    if (!b || r.kaspiPrice - r.storePrice > b.kaspiPrice - b.storePrice) best.set(r.externalId, r);
  }
  // The biggest real gaps first, whatever the store, then at most CHANNEL.storesPer a store (the post groups them by store).
  const cats = new Map<string, number>(), perStore = new Map<string, number>(), out: CheaperThere[] = [];
  const ranked = all.filter((r) => best.get(r.externalId) === r).sort((a, b) => a.pct - b.pct);
  for (const r of ranked) {
    if ((perStore.get(r.store) ?? 0) >= CHANNEL.storesPer) continue;
    if (!pickForChannel([{ ...r, now: r.storePrice }], 1, new Set(), cats).length) continue;
    perStore.set(r.store, (perStore.get(r.store) ?? 0) + 1);
    out.push(r);
  }
  return out;
}
