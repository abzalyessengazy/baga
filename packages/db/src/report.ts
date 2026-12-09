import type postgres from "postgres";
import { personReliable, WAITING } from "@baga/core";
import { alertStats, type AlertStats } from "./alertStats";
import { SIMILAR_REASONS } from "./stores";
import { caughtSavings, storeCaught } from "./savings";
import { quietTrackingsReady } from "./waiting";

/**
 * The daily owner report (DECISIONS.md, 2026-11-11 "Daily owner report"): numbers read from the database only,
 * so the report can never state a figure the data does not hold. Read-only queries; days are Almaty days (UTC+5).
 * Visit-, person- and account-based numbers as in docs/STATS.md, "KPI definitions" (packages/core/src/metrics.ts).
 */
export interface FunnelDay {
  /** Person-based: browsers (events.vid); reliable only on days from PERSON_METRICS_FROM (`peopleReliable`). */
  people: number;
  /** Person-based: browsers already seen on an earlier day. */
  returning: number;
  /** Visit-based: browser tabs active that day; productViews, pastes, tracks and channels count tabs too. */
  tabs: number;
  productViews: number;
  pastes: number;
  tracks: number;
  channels: number;
}

export interface OwnerReport {
  /** The Almaty day the visitor numbers describe (yesterday at report time), YYYY-MM-DD. */
  day: string;
  funnel: FunnelDay;
  /** The average of the 7 days before `day`. */
  funnelWeek: FunnelDay;
  /** Whether person numbers can be used for `day`, and for the 7 days before it. */
  peopleReliable: boolean;
  weekPeopleReliable: boolean;
  /** Visits (tabs) arriving with a utm_source on `day` (posts and campaigns), and the top sources. */
  utmVisits: number;
  sources: { source: string; n: number }[];
  /** Today's Kaspi collection: runs started since Almaty midnight. */
  /** `lastOk`: the latest run today finished without stopping, so earlier stops (`aborted`) are already behind. */
  /** `leftDue`: active products that were due well before today's daily run ended and are still unchecked (0 while it runs). */
  collector: { runs: number; requests: number; running: boolean; checked: number; changed: number; failed: number; aborted: string[]; lastOk: boolean;
    leftDue: number };
  catalog: { products: number; fresh3d: number; inStock: number; history7d: number; history30d: number; seedQueue: number; linksWaiting: number };
  /** Technodom: requests, priced and failed over the last 24 h; startedAt is the latest run ever. */
  store: { startedAt: string | null; requests: number; priced: number; failed: number; aborted: string | null; pendingMatches: number;
    compared: number; cheaperThere: number };
  cityPrices24h: number;
  manual24h: { done: number; failed: number; blocked: number };
  people: { watchers: number; newWatchers: number; connected: number; activeTrackings: number; newTrackings: number;
    newTrackings7d: number;
    /** People with a tracking that is still on, and how many of them an alert can reach (Telegram or a confirmed email). */
    trackers: number; reachable: number };
  /** The connect step over 7 days, per visit (migration 0037): visits that set a price, then tapped Telegram or sent an
   * email confirmation, then connected. Taps count only from 0037 on. */
  connect7d: { tracked: number; tappedTelegram: number; sentEmail: number; connected: number };
  alerts: { targetSent24h: number; firstPriceSent24h: number; failed24h: number; boughtYes: number; boughtAnswered: number };
  /** Notification numbers of the last 24 h, the same definitions as the dashboard (alertStats). */
  alerts24h: AlertStats;
  /** Tenge: start price minus alert price, per tracking; "saved" only where the person answered «Да, купил». */
  savings: { confirmed: number; confirmedCount: number; dropsCaught: number; dropsCaughtCount: number };
  /** «Ваша цена есть на …» told (migration 0048): how many, and how far below Kaspi, summed. */
  storeCaught?: { count: number; amount: number };
  /** «Вы купили?» over all time, people only: trackings asked, each answer, and removals as «купил в другом месте». */
  boughtPath?: { asked: number; yes: number; later: number; no: number; elsewhere: number };
  /** «Всё ещё ждёте?» (migration 0049; null before it): asked, each answer, and trackings dormant now. */
  waiting?: { asked: number; keep: number; low: number; stop: number; dormant: number } | null;
  /** «Поделиться» over 7 days (migration 0050), by the way it went (native, whatsapp, telegram, copy). */
  shares7d?: { how: string; n: number }[];
  /** The product page tour, last 7 days (migration 0051): visits that saw it, finished, skipped (by step), and how many of each then set a price. */
  /** Clicks to the Telegram channel through /go/tg, last 7 days, by where they came from (migration 0052). */
  tgChannel7d?: { from: string; n: number }[];
  tour7d?: { started: number; done: number; skipped: number; doneTracked: number; skippedTracked: number; skips: { step: string; n: number }[] };
}

/** Kazakhstan is one zone, UTC+5, since March 2024: Almaty and Atyrau days are the same. */
const DAY = "Asia/Almaty";

export async function ownerReport(sql: postgres.Sql): Promise<OwnerReport> {
  const [today] = await sql<{ day: string }[]>`
    select to_char((now() at time zone ${DAY})::date - 1, 'YYYY-MM-DD') as day`;
  const day = today!.day;
  // Before migration 0025 there is no browser id: visitors are then counted by tab.
  const [col] = await sql<{ hasVid: boolean }[]>`
    select exists (select 1 from information_schema.columns where table_name = 'events' and column_name = 'vid') as "hasVid"`;
  const vid = col!.hasVid ? sql`vid` : sql`null::text`;
  const funnelRows = await sql<(FunnelDay & { d: string })[]>`
    with e as (
      select (at at time zone ${DAY})::date as d, name, sid, ${vid} as vid from events
      where at >= ((${day}::date - 7)::timestamp at time zone ${DAY}) and at < ((${day}::date + 1)::timestamp at time zone ${DAY})
    ), firsts as (
      select ${vid} as vid, min((at at time zone ${DAY})::date) as first_day from events where ${vid} is not null group by 1
    )
    select to_char(e.d, 'YYYY-MM-DD') as d,
      count(distinct e.vid)::int as people,
      count(distinct e.vid) filter (where f.first_day < e.d)::int as returning,
      count(distinct e.sid)::int as tabs,
      count(distinct e.sid) filter (where e.name = 'product_view')::int as "productViews",
      count(distinct e.sid) filter (where e.name = 'paste')::int as pastes,
      count(distinct e.sid) filter (where e.name = 'track')::int as tracks,
      count(distinct e.sid) filter (where e.name = 'channel')::int as channels
    from e left join firsts f on f.vid = e.vid group by e.d`;
  const empty: FunnelDay = { people: 0, returning: 0, tabs: 0, productViews: 0, pastes: 0, tracks: 0, channels: 0 };
  const funnel = { ...empty, ...stripDay(funnelRows.find((r) => r.d === day)) };
  const week = funnelRows.filter((r) => r.d !== day);
  const funnelWeek = Object.fromEntries(
    (Object.keys(empty) as (keyof FunnelDay)[]).map((k) => [k, Math.round((week.reduce((s, r) => s + r[k], 0) / 7) * 10) / 10]),
  ) as unknown as FunnelDay;

  const sources = await sql<{ source: string; n: number }[]>`
    select coalesce(source, 'direct') as source, count(distinct sid)::int as n from events
    where name = 'visit' and at >= (${day}::timestamp at time zone ${DAY}) and at < ((${day}::date + 1)::timestamp at time zone ${DAY})
    group by 1 order by 2 desc limit 8`;
  const [utm] = await sql<{ n: number }[]>`
    select count(distinct sid)::int as n from events
    where name = 'visit' and source is not null and source !~ '\\.' and source <> 'direct'
      and at >= (${day}::timestamp at time zone ${DAY}) and at < ((${day}::date + 1)::timestamp at time zone ${DAY})`;

  // Products checked and lowest prices changed today come from product_state and observations, so a report during a run is already right
  // (collection_runs.checked is written when a run ends).
  const [collector] = await sql<(Omit<OwnerReport["collector"], "aborted"> & { aborted: string[] | null })[]>`
    with today as (select ((now() at time zone ${DAY})::date::timestamp at time zone ${DAY}) as t)
    select count(r.id)::int as runs, coalesce(sum(r.requests), 0)::int as requests,
      bool_or(r.finished_at is null) is true as running,
      (select count(*) from product_state, today where last_checked_at >= today.t)::int as checked,
      -- Products whose lowest price moved today against their previous observation (not seller-count changes).
      (select count(distinct o.product_id) from (
         select product_id, observed_at, min_price, lag(min_price) over (partition by product_id order by observed_at) as prev
         from price_observations where product_id in (select product_id from price_observations, today where observed_at >= today.t)
       ) o, today where o.observed_at >= today.t and o.prev is not null and o.min_price is distinct from o.prev)::int as changed,
      coalesce(sum(r.failed), 0)::int as failed,
      array_remove(array_agg(distinct r.aborted_reason), null) as aborted,
      coalesce((select l.finished_at is not null and l.aborted_reason is null from collection_runs l, today
        where l.started_at >= today.t and l.runner <> 'manual' order by l.started_at desc limit 1), false) as "lastOk",
      -- Due at least 30 min before the daily run ended and still not checked: what the window had no room for. Replaces
      -- a request floor (19 Nov: calm products went weekly, a clean day sent 924 requests and was called short).
      (select count(*) from collection_schedule cs join products p on p.id = cs.product_id and p.status = 'active'
        where cs.next_check_at < (select max(l.finished_at) - interval '30 minutes' from collection_runs l, today
          where l.started_at >= today.t and l.runner <> 'manual'))::int as "leftDue"
    -- The daily run only: manual checks are reported on their own (manual24h). On 16 Nov a manual check's 403 made the
    -- report call the clean morning run «blocked».
    from today left join collection_runs r on r.started_at >= today.t and r.runner <> 'manual'`;

  const [catalog] = await sql<OwnerReport["catalog"][]>`
    select count(*)::int as products,
      -- On schedule: checked in the last 3 days, or not due yet (a steady or less wanted product is checked every 2nd
      -- or 3rd day on purpose since 16 Nov; it is not "missed"). 18 Nov: the plain 3-day count said 89% on clean runs.
      count(*) filter (where s.last_checked_at > now() - interval '3 days' or cs.next_check_at > now())::int as "fresh3d",
      count(*) filter (where s.in_stock)::int as "inStock",
      count(*) filter (where s.observed_since < now() - interval '7 days')::int as "history7d",
      count(*) filter (where s.observed_since < now() - interval '30 days')::int as "history30d",
      (select count(*) from seed_queue)::int as "seedQueue",
      (select count(*) from short_link_queue where status = 'pending')::int as "linksWaiting"
    from products p join product_state s on s.product_id = p.id left join collection_schedule cs on cs.product_id = p.id
    where p.status = 'active'`;

  // Today's store runs together (Almaty day): the main run plus backup starts that find nothing due. Not the last 24 h:
  // on 16 Nov the evening report repeated a stop from an extra run the evening before.
  const [lastStore] = await sql<{ startedAt: string | null; requests: number; priced: number; failed: number; aborted: string | null }[]>`
    select (select max(started_at) from store_runs)::text as "startedAt",
      coalesce(sum(requests), 0)::int as requests, coalesce(sum(priced), 0)::int as priced, coalesce(sum(failed), 0)::int as failed,
      string_agg(distinct aborted_reason, '; ') as aborted
    from store_runs where started_at >= (now() at time zone ${DAY})::date::timestamp at time zone ${DAY}`;
  const [cmp] = await sql<{ pending: number; compared: number; cheaper: number }[]>`
    with lp as (select distinct on (match_id) match_id, price, in_stock, observed_at from store_prices order by match_id, observed_at desc)
    -- Only pairs /admin asks about: colour-only doubts are shown as «похожий» and need nobody (15 Nov: the report said
    -- «Review 53», /admin showed none).
    select (select count(*) from store_matches where status = 'pending'
              and not (coalesce(reason, '') = any(${SIMILAR_REASONS as unknown as string[]})))::int as pending,
      count(lp.match_id)::int as compared,
      count(*) filter (where lp.price < s.current_min_price * 0.99)::int as cheaper
    from store_matches m join lp on lp.match_id = m.id join product_state s on s.product_id = m.product_id
    where m.status = 'confirmed' and lp.in_stock and s.in_stock and lp.observed_at > now() - interval '3 days'`;

  const [city] = await sql<{ n: number }[]>`select count(*)::int as n from city_prices where observed_at > now() - interval '24 hours'`;
  const [manual] = await sql<OwnerReport["manual24h"][]>`
    select count(*) filter (where status = 'done')::int as done, count(*) filter (where status = 'failed')::int as failed,
      count(*) filter (where status = 'blocked')::int as blocked
    from manual_checks where requested_at > now() - interval '24 hours'`;

  const [people] = await sql<OwnerReport["people"][]>`
    select (select count(*) from watchers where not internal)::int as watchers,
      (select count(*) from watchers where not internal and created_at > now() - interval '24 hours')::int as "newWatchers",
      (select count(*) from watchers where not internal and (telegram_chat_id is not null or email_confirmed_at is not null or exists (select 1 from push_subscriptions ps where ps.watcher_id = watchers.id)))::int as connected,
      (select count(*) from trackings where watcher_id is not null and not exists (select 1 from watchers tw where tw.id = trackings.watcher_id and tw.internal) and status = 'active')::int as "activeTrackings",
      (select count(*) from trackings where watcher_id is not null and not exists (select 1 from watchers tw where tw.id = trackings.watcher_id and tw.internal) and created_at > now() - interval '24 hours')::int as "newTrackings",
      (select count(*) from trackings where watcher_id is not null and not exists (select 1 from watchers tw where tw.id = trackings.watcher_id and tw.internal) and created_at > now() - interval '7 days')::int as "newTrackings7d",
      t.trackers, t.reachable
    from (select count(*)::int as trackers,
        count(*) filter (where w.telegram_chat_id is not null or w.email_confirmed_at is not null
          or exists (select 1 from push_subscriptions ps where ps.watcher_id = w.id))::int as reachable
      from watchers w where not w.internal
        and exists (select 1 from trackings k where k.watcher_id = w.id and k.status in ('pending', 'active'))) t`;

  const [connect7d] = await sql<OwnerReport["connect7d"][]>`
    with tr as (select distinct sid from events where name = 'track' and at > now() - interval '7 days')
    select count(*)::int as tracked,
      count(*) filter (where exists (select 1 from events e where e.sid = tr.sid and e.name = 'channel_tap' and e.detail like 'telegram%'))::int as "tappedTelegram",
      count(*) filter (where exists (select 1 from events e where e.sid = tr.sid and e.name = 'channel_tap' and e.detail = 'email'))::int as "sentEmail",
      count(*) filter (where exists (select 1 from events e where e.sid = tr.sid and e.name = 'channel'))::int as connected
    from tr`;

  const [alerts] = await sql<OwnerReport["alerts"][]>`
    select count(*) filter (where type = 'target_reached' and status = 'sent' and sent_at > now() - interval '24 hours')::int as "targetSent24h",
      count(*) filter (where type = 'first_price' and status = 'sent' and sent_at > now() - interval '24 hours')::int as "firstPriceSent24h",
      count(*) filter (where status = 'failed' and created_at > now() - interval '24 hours')::int as "failed24h",
      (select count(*) from trackings where bought = 'yes' and not exists (select 1 from watchers tw where tw.id = trackings.watcher_id and tw.internal))::int as "boughtYes",
      (select count(*) from trackings where bought is not null and not exists (select 1 from watchers tw where tw.id = trackings.watcher_id and tw.internal))::int as "boughtAnswered"
    from notifications`;

  const people_ = sql`not exists (select 1 from watchers tw where tw.id = t.watcher_id and tw.internal) and t.watcher_id is not null`;
  const [boughtPath] = await sql<NonNullable<OwnerReport["boughtPath"]>[]>`
    select count(*) filter (where t.bought_asked_at is not null)::int as asked,
      count(*) filter (where t.bought = 'yes')::int as yes, count(*) filter (where t.bought = 'later')::int as later,
      count(*) filter (where t.bought = 'no')::int as no, count(*) filter (where t.removed_reason = 'bought_elsewhere')::int as elsewhere
    from trackings t where ${people_}`;
  // Dormant: the collector's notDormant rule (apps/worker/src/collect.ts; packages/core/src/waiting.ts).
  // Checked first: the report runs in one read-only transaction, where a failed query cannot be caught.
  const quietReady = await quietTrackingsReady(sql);
  let waiting: OwnerReport["waiting"] = null;
  if (quietReady) [waiting = null] = await sql<NonNullable<OwnerReport["waiting"]>[]>`
    select count(*) filter (where t.waiting_asked_at is not null)::int as asked,
      count(*) filter (where t.waiting_answer = 'keep')::int as keep, count(*) filter (where t.waiting_answer = 'low')::int as low,
      count(*) filter (where t.waiting_answer = 'stop')::int as stop,
      count(*) filter (where t.status = 'active' and t.product_id is not null and greatest(t.created_at, w.last_seen_at, t.kept_at,
          (select max(n.sent_at) from notifications n where n.tracking_id = t.id and n.status = 'sent' and n.type in ('target_reached', 'store_target')))
          < now() - make_interval(days => ${WAITING.quietDays})
        and (not (w.telegram_chat_id is not null or w.email_confirmed_at is not null) or t.waiting_asked_at < now() - make_interval(days => ${WAITING.answerDays})))::int as dormant
    from trackings t join watchers w on w.id = t.watcher_id where not w.internal`;

  const shares7d = await sql<{ how: string; n: number }[]>`
    select coalesce(detail, 'other') as how, count(*)::int as n from events
    where name = 'share' and at > now() - interval '7 days' group by 1 order by 2 desc`;

  const [tourRow] = await sql<{ started: number; done: number; skipped: number; doneTracked: number; skippedTracked: number }[]>`
    with t as (select sid, detail from events where name = 'tour' and at > now() - interval '7 days'),
      tracked as (select distinct sid from events where name = 'track' and at > now() - interval '7 days')
    select count(distinct sid) filter (where detail in ('start', 'replay'))::int as started,
      count(distinct sid) filter (where detail = 'done')::int as done,
      count(distinct sid) filter (where left(detail, 5) = 'skip_')::int as skipped,
      count(distinct sid) filter (where detail = 'done' and sid in (select sid from tracked))::int as "doneTracked",
      count(distinct sid) filter (where left(detail, 5) = 'skip_' and sid in (select sid from tracked))::int as "skippedTracked"
    from t`;
  const tourSkips = await sql<{ step: string; n: number }[]>`
    select substr(detail, 6) as step, count(*)::int as n from events
    where name = 'tour' and left(detail, 5) = 'skip_' and at > now() - interval '7 days' group by 1 order by 2 desc`;
  const tgChannel7d = await sql<{ from: string; n: number }[]>`
    select coalesce(detail, 'other') as from, count(*)::int as n from events
    where name = 'tg_channel' and at > now() - interval '7 days' group by 1 order by 2 desc`;
  const tour7d = tourRow ? { ...tourRow, skips: tourSkips } : undefined;

  const savings = await caughtSavings(sql);
  const inStores = await storeCaught(sql);

  return {
    day, funnel, funnelWeek, utmVisits: utm?.n ?? 0, sources,
    peopleReliable: personReliable(day),
    weekPeopleReliable: personReliable(new Date(Date.parse(`${day}T00:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10)),
    alerts24h: await alertStats(sql, { from: new Date(Date.now() - 86_400_000), to: new Date() }),
    collector: { ...collector!, aborted: collector!.aborted ?? [] },
    catalog: catalog!,
    store: { startedAt: lastStore?.startedAt ?? null, requests: lastStore?.requests ?? 0, priced: lastStore?.priced ?? 0,
      failed: lastStore?.failed ?? 0, aborted: lastStore?.aborted ?? null, pendingMatches: cmp?.pending ?? 0,
      compared: cmp?.compared ?? 0, cheaperThere: cmp?.cheaper ?? 0 },
    cityPrices24h: city?.n ?? 0, manual24h: manual!, people: people!, connect7d: connect7d!, alerts: alerts!, savings: savings!, storeCaught: { count: inStores.count, amount: inStores.amount },
    boughtPath: boughtPath!, waiting: waiting ?? null, shares7d, tour7d, tgChannel7d,
  };
}

function stripDay(r: (FunnelDay & { d: string }) | undefined): Partial<FunnelDay> {
  if (!r) return {};
  const { d: _d, ...rest } = r;
  return rest;
}
