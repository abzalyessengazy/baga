import type postgres from "postgres";
import { GIFT_LISTING_PATTERN } from "@baga/core";

/**
 * What BAĞA's alerts caught (the owner's report since 12 Nov; on the home page since 20 Nov 2026, the owner: «it doesn't
 * mean we didn't help»). For every tracking whose target alert went out (Telegram, email or browser): the price when it
 * began (the lowest observed then, else the first one after; a city tracking: that city's) minus the lowest price an
 * alert reported; only plausible drops count (view caught_live, migration 0042). The sum never shrinks: a drop once
 * caught stays in the caught_drops ledger after the person deletes their data or the tracking ends. `confirmed`: the
 * part people said they bought (live). The team's own trackings left out. Observed prices only.
 */
export interface CaughtSavings { confirmed: number; confirmedCount: number; dropsCaught: number; dropsCaughtCount: number; dropsCaughtProducts: number }

export async function caughtSavings(sql: postgres.Sql): Promise<CaughtSavings> {
  // float8, not int: a sum of tenge can pass int4 (2 147 483 647) and would fail the whole home receipt (audit 20 Nov).
  const [r] = await sql<CaughtSavings[]>`
    with live as (select tracking_id, product_id, bought, start_price - alert_price as drop from caught_live),
    every as (
      select tracking_id, product_id, drop from live
      union all
      select c.tracking_id, c.product_id, c.start_price - c.alert_price from caught_drops c
      where not exists (select 1 from live l where l.tracking_id = c.tracking_id))
    select (select coalesce(sum(drop), 0)::float8 from live where bought = 'yes') as confirmed,
      (select count(*)::int from live where bought = 'yes') as "confirmedCount",
      coalesce(sum(drop), 0)::float8 as "dropsCaught", count(*)::int as "dropsCaughtCount", count(distinct product_id)::int as "dropsCaughtProducts"
    from every`;
  return r ?? { confirmed: 0, confirmedCount: 0, dropsCaught: 0, dropsCaughtCount: 0, dropsCaughtProducts: 0 };
}

/** Writes newly caught drops to the ledger (after the worker's sends); a later, lower alert of the same tracking counts. */
export async function recordCaughtDrops(sql: postgres.Sql): Promise<void> {
  await sql`insert into caught_drops (tracking_id, product_id, start_price, alert_price)
    select tracking_id, product_id, start_price, alert_price from caught_live
    on conflict (tracking_id) do update set alert_price = least(caught_drops.alert_price, excluded.alert_price)`;
}

/**
 * «Ваша цена есть на Halyk Market / Technodom / Sulpak» told to real people (the owner, 2 Dec 2026; migration 0048): one
 * per tracking and store match, and how much below Kaspi's lowest observed price the store's price was when the message
 * went out, summed. Never shrinks (the store_caught ledger keeps a find after the tracking ends). Observed prices only.
 * Zero until migration 0048 is applied.
 */
export interface StoreCaught { count: number; amount: number; products: number }

export async function storeCaught(sql: postgres.Sql): Promise<StoreCaught> {
  try {
    const [r] = await sql<StoreCaught[]>`
      with live as (select tracking_id, match_id, product_id, kaspi_price - store_price as below from store_caught_live),
      every as (
        select product_id, below from live
        union all
        select c.product_id, c.kaspi_price - c.store_price from store_caught c
        where not exists (select 1 from live l where l.tracking_id = c.tracking_id and l.match_id = c.match_id))
      select count(*)::int as count, coalesce(sum(below), 0)::float8 as amount, count(distinct product_id)::int as products from every
      -- A Kaspi listing «+ подарок» is left out of the sum (GIFT_LISTING_PATTERN): its Kaspi price is the gift bundle's.
      where not exists (select 1 from products p where p.id = every.product_id and p.title ~* ${GIFT_LISTING_PATTERN})`;
    return r ?? { count: 0, amount: 0, products: 0 };
  } catch (e) {
    if ((e as { code?: string }).code === "42P01") return { count: 0, amount: 0, products: 0 };
    throw e;
  }
}

/** Writes newly told store finds to the ledger (after the worker's sends); a later, lower store price of the same pair counts. */
export async function recordStoreCaught(sql: postgres.Sql): Promise<void> {
  await sql`insert into store_caught (tracking_id, match_id, product_id, store, store_price, kaspi_price, sent_at)
    select tracking_id, match_id, product_id, store, store_price, kaspi_price, sent_at from store_caught_live
    on conflict (tracking_id, match_id) do update set store_price = least(store_caught.store_price, excluded.store_price)`;
}
