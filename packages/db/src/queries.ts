import type postgres from "postgres";
import type { ProductSnapshot } from "@baga/kaspi";
import { CALM, PARKED_MINUTES, slugWords } from "@baga/core";
import { likePattern } from "./like";

export interface ProductRow {
  id: number;
  externalId: string;
  slug: string | null;
  title: string;
  imageUrl: string | null;
  categoryPath: string[];
  currentMinPrice: number | null;
  offerCount: number;
  inStock: boolean;
  /** Kaspi answered 404: no longer sold there. Its observed history stays. */
  delisted: boolean;
  lastCheckedAt: Date | null;
  observedSince: Date;
  /** Checked weekly because its price has been calm 2+ weeks (CALM, DECISIONS 2026-11-18): the page says so. */
  weekly: boolean;
}

export async function getProductByExternalId(sql: postgres.Sql, externalId: string): Promise<ProductRow | null> {
  const rows = await sql<ProductRow[]>`
    select p.id, p.external_id as "externalId", p.slug, p.title, p.image_url as "imageUrl",
           p.category_path as "categoryPath", s.current_min_price as "currentMinPrice",
           coalesce(s.offer_count, 0) as "offerCount", coalesce(s.in_stock, false) as "inStock",
           p.status = 'delisted' as delisted, s.last_checked_at as "lastCheckedAt", coalesce(s.observed_since, p.first_seen_at) as "observedSince",
           coalesce((select cs.interval_minutes >= ${CALM.intervalMinutes} and cs.interval_minutes < ${PARKED_MINUTES} and coalesce(s.in_stock, false)
             from collection_schedule cs where cs.product_id = p.id), false) as weekly
    from products p
    join marketplaces m on m.id = p.marketplace_id and m.code = 'kaspi'
    left join product_state s on s.product_id = p.id
    where p.external_id = ${externalId}`;
  return rows[0] ?? null;
}

/** Daily lowest observed price. Days without a check are absent, never interpolated. All of it by default (18 Nov:
 * «Все» shows every observed day, however long ago). */
export async function getDailyLows(sql: postgres.Sql, productId: number, days = 3650) {
  return sql<{ day: string; price: number }[]>`
    select to_char(date_trunc('day', observed_at at time zone 'Asia/Almaty'), 'YYYY-MM-DD') as day,
           min(min_price)::int as price
    from price_observations
    where product_id = ${productId} and min_price is not null
      and observed_at > now() - make_interval(days => ${days})
    group by 1 order by 1`;
}

/**
 * The sellers of the latest check, cheapest first. `prevPrice`/`changedAt`: the seller's price before its latest change
 * and when that change was seen (migration 0039), only for a change in the last 30 days.
 */
export async function getOffers(sql: postgres.Sql, productId: number) {
  return sql<{ sellerId: string; sellerName: string; sellerRating: number | null; sellerReviews: number | null; price: number; deliveryDuration: string | null;
    prevPrice: number | null; changedAt: Date | null }[]>`
    select se.external_id as "sellerId", se.name as "sellerName", se.rating as "sellerRating", se.reviews as "sellerReviews",
           o.price, o.delivery_duration as "deliveryDuration", ch.prev as "prevPrice", ch.at as "changedAt"
    from offers_current o join sellers se on se.id = o.seller_id
    left join lateral (
      select h[2] as prev, at from (
        select array_agg(p.price order by p.seen_at desc) as h, max(p.seen_at) as at
        from (select price, seen_at from offer_prices p where p.product_id = o.product_id and p.seller_id = o.seller_id
              order by seen_at desc limit 2) p) x
      where x.at > now() - interval '30 days' and h[1] = o.price and h[2] is not null) ch on true
    where o.product_id = ${productId} order by o.price asc limit 50`;
}

/**
 * Stores a snapshot. Writes a price observation only when something changed, or once a day as a heartbeat.
 * Returns whether the min price changed.
 */
export async function saveSnapshot(
  sql: postgres.Sql,
  snap: ProductSnapshot,
  slug: string | null,
  runId: number | null,
  opts: { pageFetched?: boolean; source?: "kaspi" | "marketparser" } = {},
) {
  const pageFetched = opts.pageFetched ?? true;
  const source = opts.source ?? "kaspi";
  return sql.begin(async (tx) => {
    const [p] = await tx<{ id: number; marketplace_id: number }[]>`
      insert into products (marketplace_id, external_id, slug, title, image_url, category_path, page_checked_at, kaspi_reviews, kaspi_rating)
      values ((select id from marketplaces where code = 'kaspi'), ${snap.externalId}, ${slug}, ${snap.title},
              ${snap.imageUrl}, ${snap.categoryPath}, ${pageFetched ? new Date() : null},
              ${pageFetched ? snap.reviews : null}, ${pageFetched ? snap.rating : null})
      on conflict (marketplace_id, external_id) do update
        set title = excluded.title, image_url = excluded.image_url, category_path = excluded.category_path,
            slug = coalesce(excluded.slug, products.slug), status = 'active',
            page_checked_at = coalesce(excluded.page_checked_at, products.page_checked_at),
            kaspi_reviews = case when excluded.page_checked_at is null then products.kaspi_reviews else excluded.kaspi_reviews end,
            kaspi_rating = case when excluded.page_checked_at is null then products.kaspi_rating else excluded.kaspi_rating end
      returning id, marketplace_id`;
    const productId = p!.id;
    const marketplaceId = p!.marketplace_id;
    // Review history (migration 0046): each read of the product page, one row per Almaty day. Inside a savepoint, so
    // the check still saves while the migration is not applied yet.
    if (pageFetched && snap.reviews != null) {
      await tx.savepoint((sp) => sp`insert into product_reviews (product_id, day, reviews, rating)
        values (${productId}, (now() at time zone 'Asia/Almaty')::date, ${snap.reviews}, ${snap.rating ?? null})
        on conflict (product_id, day) do update set reviews = excluded.reviews, rating = excluded.rating`)
        .catch((e: { code?: string }) => { if (e.code !== "42P01") throw e; });
    }
    // Watcher trackings made while the product was still queued (migration 0007).
    await tx`update trackings set product_id = ${productId} where external_id = ${snap.externalId} and product_id is null`;
    // heartbeat_due: the last observation is on an earlier Almaty calendar day (or there is none), so every
    // day with a check gets a point even when nothing changed. (It was "> 24 h", which skipped days.)
    const [prev] = await tx<{ current_min_price: number | null; offer_count: number; in_stock: boolean; heartbeat_due: boolean }[]>`
      select s.current_min_price, s.offer_count, s.in_stock,
             coalesce(
               ((select max(observed_at) from price_observations o where o.product_id = s.product_id) at time zone 'Asia/Almaty')::date
                 < (now() at time zone 'Asia/Almaty')::date,
               true) as heartbeat_due
      from product_state s where s.product_id = ${productId}`;
    const prices = snap.offers.map((o) => o.price);
    const median = prices.length ? prices[Math.floor(prices.length / 2)]! : null;
    const changed =
      !prev ||
      prev.current_min_price !== snap.minPrice ||
      prev.offer_count !== snap.offerCount ||
      prev.in_stock !== snap.inStock;
    const heartbeatDue = !prev || prev.heartbeat_due;
    if (changed || heartbeatDue) {
      await tx`insert into price_observations (product_id, min_price, median_price, offer_count, in_stock, run_id, source)
               values (${productId}, ${snap.minPrice}, ${median}, ${snap.offerCount}, ${snap.inStock}, ${runId}, ${source})`;
    }
    await tx`
      insert into product_state (product_id, current_min_price, offer_count, in_stock, last_checked_at, last_changed_at)
      values (${productId}, ${snap.minPrice}, ${snap.offerCount}, ${snap.inStock}, now(), now())
      on conflict (product_id) do update set
        current_min_price = excluded.current_min_price, offer_count = excluded.offer_count,
        in_stock = excluded.in_stock, last_checked_at = now(),
        last_changed_at = case when ${changed} then now() else product_state.last_changed_at end`;
    await tx`delete from offers_current where product_id = ${productId}`;
    // All sellers, offers and today's seller records in three statements, whatever the number of sellers: one
    // statement per seller cost ~1 s a check from the runner (6 Nov 2026). A seller listed twice keeps its cheaper
    // offer (offers come cheapest first), as the old per-row "least" did.
    const offers = [...new Map([...snap.offers].reverse().map((o) => [o.sellerId, o])).values()].reverse();
    if (offers.length) {
      const sellers = await tx<{ id: number; external_id: string }[]>`
        insert into sellers ${tx(offers.map((o) => ({
          marketplace_id: marketplaceId, external_id: o.sellerId, name: o.sellerName, rating: o.sellerRating, reviews: o.sellerReviews,
        })))}
        on conflict (marketplace_id, external_id) do update set name = excluded.name, rating = excluded.rating, reviews = excluded.reviews
        returning id, external_id`;
      const idOf = new Map(sellers.map((x) => [x.external_id, x.id]));
      await tx`insert into offers_current ${tx(offers.map((o) => ({
        product_id: productId, seller_id: idOf.get(o.sellerId)!, price: o.price, delivery_duration: o.deliveryDuration,
      })))}`;
      // Each seller's own history (migration 0039): a row only when its price differs from its last one.
      await tx`insert into offer_prices (product_id, seller_id, price)
        select o.product_id, o.seller_id, o.price from offers_current o
        where o.product_id = ${productId} and o.price > 0 and o.price is distinct from (
          select p.price from offer_prices p where p.product_id = o.product_id and p.seller_id = o.seller_id order by p.seen_at desc limit 1)`;
      // Today's rating and review count of each shop (migration 0016), the day's latest value.
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Almaty" }).format(new Date());
      const daily = offers.filter((o) => o.sellerReviews != null || o.sellerRating != null)
        .map((o) => ({ seller_id: idOf.get(o.sellerId)!, day, rating: o.sellerRating, reviews: o.sellerReviews }));
      if (daily.length) {
        await tx`insert into seller_daily ${tx(daily)}
          on conflict (seller_id, day) do update set rating = excluded.rating, reviews = excluded.reviews`;
      }
    }
    await tx`insert into collection_schedule (product_id) values (${productId}) on conflict do nothing`;
    return { productId, priceChanged: !prev || prev.current_min_price !== snap.minPrice, previousMin: prev?.current_min_price ?? null };
  });
}

export type QueuedRequest = { status: "pending" | "not_found"; addedAt: Date; slug: string | null };

/** A queued product request (seed or visitor), if any. */
export async function getQueuedRequest(sql: postgres.Sql, externalId: string): Promise<QueuedRequest | null> {
  const rows = await sql<{ status: "pending" | "not_found"; added_at: Date; slug: string | null }[]>`
    select status, added_at, slug from seed_queue where external_id = ${externalId}`;
  return rows[0] ? { status: rows[0].status, addedAt: rows[0].added_at, slug: rows[0].slug } : null;
}

export interface ShortLinkRow { code: string; path: string; status: "pending" | "resolved" | "failed"; externalId: string | null; slug: string | null }

/** Queues a short link the website could not resolve. Returns the row (existing or new), or "full". */
export async function queueShortLink(sql: postgres.Sql, code: string, path: string, maxPending = 300): Promise<ShortLinkRow | "full"> {
  const existing = await getShortLink(sql, code);
  if (existing) return existing;
  const [p] = await sql<{ n: number }[]>`select count(*)::int as n from short_link_queue where status = 'pending'`;
  if ((p?.n ?? 0) >= maxPending) return "full";
  await sql`insert into short_link_queue (code, path) values (${code}, ${path}) on conflict (code) do nothing`;
  return (await getShortLink(sql, code))!;
}

export async function getShortLink(sql: postgres.Sql, code: string): Promise<ShortLinkRow | null> {
  const rows = await sql<ShortLinkRow[]>`select code, path, status, external_id as "externalId", slug from short_link_queue where code = ${code}`;
  return rows[0] ?? null;
}

/** True while a collector run has started and not finished (runs last at most the 4 h 45 min window). */
/**
 * Why a hand-run Kaspi tool (discover, probe, probe-scale) must not send a request now, or null (rule 6: one Kaspi client
 * at a time, nothing after a 403/429 the same day). Manual runs do not count: they send no Kaspi request.
 */
export async function kaspiBusy(sql: postgres.Sql): Promise<string | null> {
  const [r] = await sql<{ running: boolean; blocked: boolean }[]>`select
    exists (select 1 from collection_runs where finished_at is null and runner <> 'manual' and started_at > now() - interval '6 hours') as running,
    exists (select 1 from collection_runs where runner <> 'manual' and aborted_reason like 'blocked%' and started_at >= date_trunc('day', now())) as blocked`;
  if (r?.blocked) return "Kaspi answered 403/429 today: no more requests until tomorrow";
  if (r?.running) return "the collector is running: two Kaspi clients at once would break the 10 s pace";
  return null;
}

export async function isCollectorRunning(sql: postgres.Sql): Promise<boolean> {
  const rows = await sql`select 1 from collection_runs where finished_at is null and started_at > now() - interval '6 hours' limit 1`;
  return rows.length > 0;
}

/**
 * Queues a visitor's request for a product we don't have. The collector fetches visitor rows first.
 * An existing seed row is promoted to visitor priority. Refuses when too many visitor rows are pending.
 */
export async function requestProduct(sql: postgres.Sql, externalId: string, slug: string | null = null, maxPending = 300): Promise<"queued" | "exists" | "full"> {
  const known = await sql`select 1 from products where external_id = ${externalId}`;
  if (known.length) return "exists";
  const already = await sql`select 1 from seed_queue where external_id = ${externalId}`;
  if (!already.length) {
    const [p] = await sql<{ n: number }[]>`select count(*)::int as n from seed_queue where source = 'visitor' and status = 'pending'`;
    if ((p?.n ?? 0) >= maxPending) return "full";
  }
  await sql`insert into seed_queue (external_id, slug, source) values (${externalId}, ${slug}, 'visitor')
    on conflict (external_id) do update set source = 'visitor', slug = coalesce(seed_queue.slug, excluded.slug)
    where seed_queue.status = 'pending'`;
  return "queued";
}

/** A tracked product as shown in search results and "already tracked" lists. Prices are observed, never estimated. */
export interface CatalogItem {
  externalId: string;
  title: string;
  imageUrl: string | null;
  minPrice: number | null;
  inStock: boolean;
}

/** How many people track a product: products others watch come first in "similar" and "popular" lists. */
function watched(sql: postgres.Sql) {
  return sql`(select count(*) from trackings t where t.product_id = p.id and t.status <> 'removed')`;
}

function catalogSelect(sql: postgres.Sql) {
  return sql`select p.external_id as "externalId", p.title, p.image_url as "imageUrl",
      s.current_min_price as "minPrice", coalesce(s.in_stock, false) as "inStock"
    from products p join product_state s on s.product_id = p.id
    where p.status = 'active'`;
}

/** Products whose title contains every word (case-insensitive). Our catalog only; never Kaspi. */
export async function searchProducts(sql: postgres.Sql, words: string[], limit = 8): Promise<CatalogItem[]> {
  if (!words.length) return [];
  const all = words.map((w) => sql`and p.title ilike ${likePattern(w)}`).reduce((a, b) => sql`${a} ${b}`);
  return sql<CatalogItem[]>`${catalogSelect(sql)} ${all}
    order by s.in_stock desc, p.is_seed desc, p.last_viewed_at desc nulls last, p.id limit ${limit}`;
}

/**
 * Tracked products sharing words with a link's slug, best matches first. Needs 2 matching words when there are
 * several (one shared colour or brand alone is not "similar").
 */
export async function similarProducts(sql: postgres.Sql, words: string[], excludeExternalId: string, limit = 6): Promise<CatalogItem[]> {
  if (!words.length) return [];
  const score = words.map((w) => sql`(p.title ilike ${likePattern(w)})::int`).reduce((a, b) => sql`${a} + ${b}`);
  const need = words.length >= 2 ? 2 : 1;
  return sql<CatalogItem[]>`${catalogSelect(sql)} and p.external_id <> ${excludeExternalId} and (${score}) >= ${need}
    order by (${score}) desc, s.in_stock desc, ${watched(sql)} desc, p.last_viewed_at desc nulls last, p.id limit ${limit}`;
}

/** Fallback list: in-stock tracked products, seed catalog first, most recently viewed first. */
export async function popularProducts(sql: postgres.Sql, excludeExternalId: string, limit = 6): Promise<CatalogItem[]> {
  return sql<CatalogItem[]>`${catalogSelect(sql)} and p.external_id <> ${excludeExternalId} and s.in_stock
    order by ${watched(sql)} desc, p.is_seed desc, p.last_viewed_at desc nulls last, s.last_checked_at desc nulls last limit ${limit}`;
}

/**
 * «Похожие товары» on the product and waiting pages (the owner, 2 Dec 2026: a Finntrail jacket was shown an SSD, an
 * iPad and an iPhone). Same Kaspi leaf category only, then its parent category, ranked by shared link words and then
 * by how close the price is; with no category to go by, products within ±RELATED.priceBand of the reference price.
 * Never random. The category is the product's own when we have it; for a product still waiting, the leaf where most
 * of our products share its link's words, the first one (Kaspi's product type: «kurtka-», «naushniki-») weighing most.
 */
export const RELATED = { priceBand: 0.25, kindBand: 0.5, minLeafShare: 0.5, minFromLeaf: 3 } as const;
export interface RelatedLists { similar: CatalogItem[]; priceRange: CatalogItem[] }
export async function relatedProducts(sql: postgres.Sql, externalId: string, linkSlug: string | null, limit = 8): Promise<RelatedLists> {
  const [own] = externalId ? await sql<{ slug: string | null; category_path: string[] | null; price: number | null }[]>`
    select p.slug, p.category_path, s.current_min_price as price from products p left join product_state s on s.product_id = p.id
    where p.external_id = ${externalId}` : [];
  const [queued] = externalId && !own ? await sql<{ min_price: number | null }[]>`
    select min_price from seed_queue where external_id = ${externalId}` : [];
  const slug = own?.slug ?? linkSlug;
  const ref = own?.price ?? queued?.min_price ?? null;
  // Words that name the product: letters, 3+ characters (sizes and memory numbers say little about the category).
  const words = (slug ? slugWords(slug) : []).filter((w, i, a) => w.length >= 3 && !/\d/.test(w) && a.indexOf(w) === i).slice(0, 8);
  const wordScore = words.length
    ? words.map((w, i) => sql`(('-' || p.slug || '-') like ${`%-${w}-%`})::int * ${i === 0 ? 3 : 1}`).reduce((a, b) => sql`${a} + ${b}`)
    : sql`0`;
  let path = own?.category_path?.length ? own.category_path : null;
  if (!path && words.length) {
    const leaves = await sql<{ path: string[]; w: number }[]>`
      select category_path as path, sum(sc)::int as w from (
        select p.category_path, (${wordScore}) as sc from products p
        where p.status = 'active' and p.slug is not null and array_length(p.category_path, 1) > 0) x
      where sc >= 3 group by category_path order by 2 desc limit 5`;
    const total = leaves.reduce((n, l) => n + l.w, 0);
    if (leaves[0] && leaves[0].w >= total * RELATED.minLeafShare) path = leaves[0].path;
  }
  const near = ref ? sql`abs(s.current_min_price - ${ref})` : sql`0`;
  const seen = new Set<string>([externalId]);
  const take = (rows: CatalogItem[]) => rows.filter((r) => !seen.has(r.externalId) && seen.add(r.externalId));
  const similar: CatalogItem[] = [];
  if (path) {
    similar.push(...take(await sql<CatalogItem[]>`${catalogSelect(sql)} and p.external_id <> ${externalId}
      and p.category_path = ${path} and s.current_min_price is not null
      order by (${wordScore}) desc, s.in_stock desc, ${near} asc, ${watched(sql)} desc limit ${limit}`));
    if (similar.length < RELATED.minFromLeaf && path.length > 1) {
      const parent = path.slice(0, -1);
      similar.push(...take(await sql<CatalogItem[]>`${catalogSelect(sql)} and p.external_id <> ${externalId}
        and p.category_path[1:${parent.length}] = ${parent} and s.current_min_price is not null and s.in_stock
        order by (${wordScore}) desc, ${near} asc, ${watched(sql)} desc limit ${limit - similar.length}`));
    }
    if (similar.length) return { similar: similar.slice(0, limit), priceRange: [] };
  }
  // No single category: the same kind of item by the link's first word (Kaspi's product type, «kurtka»), in a price
  // range near it, so a 50 000 ₸ jacket is not offered a dog's coat (2 Dec 2026: «kurtka» spans hunting, men's and pets').
  const type = words[0];
  if (!path && type && ref) {
    const kind = take(await sql<CatalogItem[]>`${catalogSelect(sql)} and p.external_id <> ${externalId} and s.in_stock
      and ('-' || p.slug || '-') like ${`%-${type}-%`}
      and s.current_min_price between ${Math.round(ref * (1 - RELATED.kindBand))} and ${Math.round(ref * (1 + RELATED.kindBand))}
      order by (${wordScore}) desc, ${near} asc, ${watched(sql)} desc limit ${limit}`);
    if (kind.length) return { similar: kind, priceRange: [] };
  }
  // Last resort, only inside the product's top category: the same price range. Without any category, nothing
  // (2 Dec 2026: a sofa and a kettle next to a jacket help nobody).
  if (!ref || !path) return { similar: [], priceRange: [] };
  const priceRange = take(await sql<CatalogItem[]>`${catalogSelect(sql)} and p.external_id <> ${externalId} and s.in_stock
    and s.current_min_price between ${Math.round(ref * (1 - RELATED.priceBand))} and ${Math.round(ref * (1 + RELATED.priceBand))}
    and p.category_path[1] = ${path[0]!}
    order by ${near} asc, ${watched(sql)} desc limit ${limit}`);
  return { similar: [], priceRange };
}
