import type postgres from "postgres";
import { DIGEST, INTERESTS, MAX_DROP_PCT, moveDirection, type Interest } from "@baga/core";
import { STORE_PRICES } from "./stores";

/**
 * Profiles, the leaderboard and the 3-day note (DECISIONS.md, 2026-11-13; migration 0027). Every number is a sum of
 * the watcher's own trackings at observed prices: nothing is estimated, and «сэкономил» counts only purchases the
 * person confirmed («Да, купил») after a target alert, by the same rule as the owner's report.
 */
export interface Profile {
  nickname: string | null; avatar: string | null; visitReason: string | null; interests: string[]; saveGoal: number | null;
  /** When the questions were answered; null = not yet. */
  profileAt: Date | null; onBoard: boolean; digest: boolean; since: Date;
  /** A team browser (migration 0030): never on the board, not in the numbers. */
  internal: boolean;
}

export async function getProfile(sql: postgres.Sql, watcherId: string): Promise<Profile | null> {
  const [p] = await sql<Profile[]>`
    select nickname, avatar, visit_reason as "visitReason", interests, save_goal as "saveGoal", profile_at as "profileAt",
           on_board as "onBoard", digest, created_at as since, internal
    from watchers where id = ${watcherId}`;
  return p ?? null;
}

export type ProfileInput = { nickname: string; avatar: string; visitReason: string | null; interests: string[]; saveGoal: number | null };

/** Saves the answers. "taken" when another watcher already has the nickname (compared without case). */
export async function saveProfile(sql: postgres.Sql, watcherId: string, x: ProfileInput): Promise<"ok" | "taken"> {
  try {
    await sql`update watchers set nickname = ${x.nickname}, avatar = ${x.avatar}, visit_reason = ${x.visitReason},
      interests = ${sql.array(x.interests)}::text[], save_goal = ${x.saveGoal}, profile_at = coalesce(profile_at, now()) where id = ${watcherId}`;
    return "ok";
  } catch (e) {
    if ((e as { code?: string }).code === "23505") return "taken";
    throw e;
  }
}

export async function setProfileFlags(sql: postgres.Sql, watcherId: string, x: { onBoard?: boolean; digest?: boolean }): Promise<void> {
  if (x.onBoard !== undefined) await sql`update watchers set on_board = ${x.onBoard} where id = ${watcherId}`;
  if (x.digest !== undefined) await sql`update watchers set digest = ${x.digest} where id = ${watcherId}`;
}

/** Stops the 3-day note from an email's link (the address and its alerts stay). */
export async function stopDigestByCode(sql: postgres.Sql, code: string): Promise<boolean> {
  const r = await sql`update watchers set digest = false where email_stop_code = ${code}`;
  return r.count > 0;
}
export async function stopDigestByChat(sql: postgres.Sql, chatId: string): Promise<boolean> {
  const r = await sql`update watchers set digest = false where telegram_chat_id = ${chatId}::bigint`;
  return r.count > 0;
}

export interface BoardRow {
  /** A short code of the watcher (not its id), so a browser can find its own row. */
  tag: string; rank: number; nickname: string | null; avatar: string | null;
  tracked: number; total: number; potential: number; saved: number;
}

/**
 * Everyone with an active tracking, ranked by «хочет сэкономить» (the current price above their own price, summed),
 * then by products tracked, then the earlier visitor. Hidden watchers are left out. Small while BAĞA is small: all
 * rows are ranked in one query.
 */
async function boardRows(sql: postgres.Sql): Promise<(BoardRow & { id: string })[]> {
  return sql<(BoardRow & { id: string })[]>`
    with t as (
      select t.watcher_id, s.current_min_price as now, t.target_price as target
      from trackings t left join product_state s on s.product_id = t.product_id
      where t.watcher_id is not null and t.status = 'active'),
    agg as (
      select watcher_id, count(*)::int as tracked, coalesce(sum(now), 0)::int as total,
             coalesce(sum(case when target * 100 >= now * (100 - ${MAX_DROP_PCT}) then greatest(now - target, 0) else 0 end), 0)::int as potential
      from t group by 1),
    -- «Сэкономил(а)»: the caught drops (view caught_live, migration 0042: plausible, city-aware) the person bought at.
    saved as (
      select t.watcher_id, sum(c.start_price - c.alert_price)::int as saved
      from caught_live c join trackings t on t.id = c.tracking_id where c.bought = 'yes'
      group by 1)
    select w.id, substr(md5(w.id::text), 1, 6) as tag, w.nickname, w.avatar, a.tracked, a.total, a.potential,
           coalesce(sv.saved, 0)::int as saved,
           (row_number() over (order by a.potential desc, a.tracked desc, w.created_at))::int as rank
    from agg a join watchers w on w.id = a.watcher_id left join saved sv on sv.watcher_id = w.id
    where w.on_board and not w.internal
    order by rank`;
}

const publicRow = ({ id: _id, ...r }: BoardRow & { id: string }): BoardRow => r;

/** The top of the board and how many are on it. */
export async function getBoard(sql: postgres.Sql, limit = 10): Promise<{ rows: BoardRow[]; total: number }> {
  const all = await boardRows(sql);
  return { rows: all.slice(0, limit).map(publicRow), total: all.length };
}

export interface ProfileStats {
  tracked: number; total: number; potential: number; saved: number;
  /** Null when hidden from the board or nothing is tracked. */
  rank: number | null; boardSize: number; tag: string | null;
  /** The row one place above: how much more «хочу сэкономить» passes it. */
  ahead: { rank: number; gap: number } | null;
}

export async function getProfileStats(sql: postgres.Sql, watcherId: string): Promise<ProfileStats> {
  const all = await boardRows(sql);
  const me = all.find((r) => r.id === watcherId);
  if (me) {
    const up = all[me.rank - 2];
    return { tracked: me.tracked, total: me.total, potential: me.potential, saved: me.saved, rank: me.rank, boardSize: all.length, tag: me.tag,
      ahead: up ? { rank: up.rank, gap: Math.max(1, up.potential - me.potential + 1) } : null };
  }
  // Hidden from the board, or nothing active: the same sums for this watcher alone.
  const [own] = await sql<{ tracked: number; total: number; potential: number }[]>`
    select count(*)::int as tracked, coalesce(sum(s.current_min_price), 0)::int as total,
           coalesce(sum(case when t.target_price * 100 >= s.current_min_price * (100 - ${MAX_DROP_PCT}) then greatest(s.current_min_price - t.target_price, 0) else 0 end), 0)::int as potential
    from trackings t left join product_state s on s.product_id = t.product_id
    where t.watcher_id = ${watcherId} and t.status = 'active'`;
  return { tracked: own?.tracked ?? 0, total: own?.total ?? 0, potential: own?.potential ?? 0, saved: 0, rank: null, boardSize: all.length, tag: null, ahead: null };
}

export interface Suggestion {
  externalId: string; title: string; titleKk: string | null; imageUrl: string | null; price: number;
  /** The highest daily low of the last 30 days and how far below it the price is now (0 = no drop). */
  high: number; pct: number; observedDays: number;
  /** In a category the visitor already tracks (else: one they said interests them, or simply a drop). */
  same: boolean;
}

/**
 * «Почему бы не следить и за этими?»: products the watcher does not track, in stock, from the categories of their
 * tracked products and the interests they named, the ones furthest below their own 30-day high first. With no
 * category to go by, the same order over the whole catalog. Observed prices only.
 */
export async function suggestFor(sql: postgres.Sql, watcherId: string, limit = 6): Promise<Suggestion[]> {
  const [w] = await sql<{ interests: string[] }[]>`select interests from watchers where id = ${watcherId}`;
  const tops = (w?.interests ?? []).filter((i): i is Interest => i in INTERESTS).map((i) => INTERESTS[i]);
  return sql<Suggestion[]>`
    with mine as (
      select t.product_id, p.category_path from trackings t join products p on p.id = t.product_id
      where t.watcher_id = ${watcherId} and t.status <> 'removed'),
    leafs as (select distinct category_path[array_length(category_path, 1)] as c from mine where array_length(category_path, 1) > 0),
    d as (
      select product_id, (observed_at at time zone 'Asia/Almaty')::date as day, min(min_price) as p
      from price_observations where min_price is not null and observed_at > now() - interval '30 days' group by 1, 2),
    h as (select product_id, max(p)::int as high, count(*)::int as days from d group by 1)
    select p.external_id as "externalId", p.title, p.title_kk as "titleKk", p.image_url as "imageUrl",
           s.current_min_price as price, greatest(h.high, s.current_min_price) as high,
           greatest(round((h.high - s.current_min_price) * 100.0 / h.high), 0)::int as pct, h.days as "observedDays",
           (p.category_path[array_length(p.category_path, 1)] in (select c from leafs)) as same
    from products p join product_state s on s.product_id = p.id join h on h.product_id = p.id
    where p.status = 'active' and s.in_stock and s.current_min_price is not null and h.days >= 3
      and p.id not in (select product_id from mine where product_id is not null)
    order by (p.category_path[array_length(p.category_path, 1)] in (select c from leafs)) desc,
             (p.category_path[1] = any(${sql.array(tops)}::text[])) desc,
             (h.high - s.current_min_price)::numeric / h.high desc, coalesce(p.kaspi_reviews, 0) desc, p.id
    limit ${limit}`;
}

export interface DigestItem { externalId: string; title: string; titleKk: string | null; imageUrl: string | null; now: number; was: number; move: -1 | 0 | 1; target: number | null }
export interface DigestDue {
  watcherId: string; locale: "ru" | "kk"; chatId: string | null; email: string | null; stopCode: string | null; nickname: string | null;
  items: DigestItem[];
}

/**
 * Watchers due their 3-day note: the note is on, alerts have somewhere to go, a product with a price is tracked,
 * and DIGEST.dueHours passed since the last note (or since they came). Each product's price now against its last
 * observed price from DIGEST.everyDays days ago or earlier (a product first seen later is left out).
 */
/** `team`: only the team's own profiles (watchers.internal), whenever asked: a sample note for the owner to look at. */
export async function digestDue(sql: postgres.Sql, limit = 200, opts: { team?: boolean } = {}): Promise<DigestDue[]> {
  const team = !!opts.team;
  const rows = await sql<{ watcherId: string; locale: "ru" | "kk"; chatId: string | null; email: string | null; stopCode: string | null; nickname: string | null;
    externalId: string; title: string; titleKk: string | null; imageUrl: string | null; now: number; was: number | null; target: number | null }[]>`
    select w.id as "watcherId", w.locale, w.telegram_chat_id::text as "chatId",
           case when w.email_confirmed_at is not null then w.email end as email, w.email_stop_code as "stopCode", w.nickname,
           p.external_id as "externalId", p.title, p.title_kk as "titleKk", p.image_url as "imageUrl", pn.now, t.target_price as target, pn.was
    from watchers w join trackings t on t.watcher_id = w.id and t.status = 'active'
    join products p on p.id = t.product_id join product_state s on s.product_id = p.id
    -- A tracking in another city (migration 0028) is told that city's prices (audit 20 Nov 2026).
    cross join lateral (select
      case when coalesce(t.city, 'almaty') = 'almaty' then s.current_min_price
        else (select cp.min_price from city_prices cp where cp.product_id = p.id and cp.city = t.city order by cp.observed_at desc limit 1) end as now,
      case when coalesce(t.city, 'almaty') = 'almaty' then
          (select o.min_price from price_observations o where o.product_id = p.id and o.min_price is not null
             and o.observed_at <= now() - make_interval(days => ${DIGEST.everyDays}) order by o.observed_at desc limit 1)
        else (select cp.min_price from city_prices cp where cp.product_id = p.id and cp.city = t.city and cp.min_price is not null
             and cp.observed_at <= now() - make_interval(days => ${DIGEST.everyDays}) order by cp.observed_at desc limit 1) end as was) pn
    where w.digest and (w.telegram_chat_id is not null or w.email_confirmed_at is not null)
      and pn.now is not null
      and (${team} or coalesce(w.digest_sent_at, w.created_at) < now() - make_interval(hours => ${DIGEST.dueHours}))
      and (not ${team} or w.internal)
    order by w.created_at, t.created_at
    limit ${limit * 20}`;
  const by = new Map<string, DigestDue>();
  for (const r of rows) {
    if (r.was === null) continue;
    let d = by.get(r.watcherId);
    if (!d) by.set(r.watcherId, d = { watcherId: r.watcherId, locale: r.locale, chatId: r.chatId, email: r.email, stopCode: r.stopCode, nickname: r.nickname, items: [] });
    d.items.push({ externalId: r.externalId, title: r.title, titleKk: r.titleKk, imageUrl: r.imageUrl, now: r.now, was: r.was, move: moveDirection(r.was, r.now), target: r.target });
  }
  return [...by.values()].slice(0, limit);
}

/**
 * Marks the note as sent before sending it (at most one per period, even if two jobs run). False = already taken;
 * otherwise the claim, with the value it replaced, so a failed send can give it back (releaseDigest).
 */
export async function claimDigest(sql: postgres.Sql, watcherId: string): Promise<false | { prev: Date | null }> {
  const r = await sql<{ prev: Date | null }[]>`
    with old as (select id, digest_sent_at as prev from watchers where id = ${watcherId} for update)
    update watchers w set digest_sent_at = now() from old
    where w.id = old.id and w.digest and coalesce(w.digest_sent_at, w.created_at) < now() - make_interval(hours => ${DIGEST.dueHours})
    returning old.prev`;
  return r.length ? { prev: r[0]!.prev } : false;
}

/**
 * Gives a claim back after a failed send, so the next run tries again (18 Dec 2026: one Telegram note failed and the
 * person would have waited three more days). Only if nothing claimed it since.
 */
export async function releaseDigest(sql: postgres.Sql, watcherId: string, prev: Date | null): Promise<void> {
  await sql`update watchers set digest_sent_at = ${prev}
    where id = ${watcherId} and digest_sent_at > now() - interval '1 hour'`;
}

/**
 * For the reminder bar of someone with no channel (AlertsBar; the owner, 2 Dec 2026: on 1 Dec two people's prices
 * were at Halyk Market and nobody could tell them): how many of their active trackings have the price now, on Kaspi
 * (current lowest, in stock) or at an exactly matched store (fresh, in stock, the same freshness the product page
 * shows), and the cheapest store with one. Observed prices only.
 */
export interface TargetMet { kaspi: number; stores: number; store: string | null }
export async function targetMetFor(sql: postgres.Sql, watcherId: string): Promise<TargetMet> {
  const [r] = await sql<TargetMet[]>`
    with mine as (
      select t.product_id, t.target_price from trackings t
      where t.watcher_id = ${watcherId} and t.status = 'active' and t.target_price is not null and coalesce(t.city, 'almaty') = 'almaty'),
    st as (
      select distinct on (mine.product_id) mine.product_id, mk.name
      from mine join store_matches m on m.product_id = mine.product_id and m.status = 'confirmed'
      join marketplaces mk on mk.id = m.marketplace_id
      join lateral (select price, in_stock, observed_at from store_prices where match_id = m.id order by observed_at desc limit 1) sp on true
      where sp.in_stock and sp.price <= mine.target_price and sp.observed_at > now() - make_interval(hours => ${STORE_PRICES.showMaxAgeHours})
      order by mine.product_id, sp.price)
    select (select count(*)::int from mine join product_state s on s.product_id = mine.product_id
              where s.in_stock and s.current_min_price <= mine.target_price) as kaspi,
           (select count(*)::int from st) as stores,
           (select name from st limit 1) as store`;
  return r ?? { kaspi: 0, stores: 0, store: null };
}
