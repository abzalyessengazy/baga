import type postgres from "postgres";
import { lowerTargetOffer, WAITING } from "@baga/core";
import { deleteWatcherTracking } from "./watchers";

/** «Всё ещё ждёте?» answers (migration 0049, packages/core/src/waiting.ts), from the Telegram buttons `w:<code>:<answer>`. */
export const WAITING_ANSWERS = ["keep", "low", "stop"] as const;
export type WaitingAnswer = (typeof WAITING_ANSWERS)[number];
export interface WaitingResult { locale: "ru" | "kk"; answer: WaitingAnswer; target: number | null }

/**
 * keep: the tracking counts as alive again for 30 days. low: the target becomes the lowest observed price of the last
 * 30 days (only when that low is above the target; else it is kept as is) and is re-armed like a target set on the
 * site. stop: removed as «цена так и не опустилась», as from «Мои товары». Only an active tracking that was asked.
 */
export async function answerWaiting(sql: postgres.Sql, code: string, answer: WaitingAnswer): Promise<WaitingResult | null> {
  const [t] = await sql<{ id: string; watcherId: string; productId: number; target: number | null; city: string | null; locale: "ru" | "kk" }[]>`
    select t.id, t.watcher_id as "watcherId", t.product_id::int as "productId", t.target_price as target, t.city, w.locale
    from trackings t join watchers w on w.id = t.watcher_id
    where t.bought_code = ${code} and t.status = 'active' and t.waiting_asked_at is not null`;
  if (!t) return null;
  if (answer === "stop") {
    await deleteWatcherTracking(sql, t.watcherId, t.id, "price_never_dropped");
    await sql`update trackings set waiting_answer = 'stop' where id = ${t.id}`;
    return { locale: t.locale, answer, target: t.target };
  }
  if (answer === "low" && (t.city ?? "almaty") === "almaty") {
    const [l] = await sql<{ low: number | null }[]>`select min(min_price)::int as low from price_observations
      where product_id = ${t.productId} and min_price is not null and observed_at > now() - interval '30 days'`;
    const low = lowerTargetOffer(t.target, l?.low ?? null);
    if (low !== null) {
      await sql`update trackings set target_price = ${low}, target_drop_pct = null, alert_state = 'armed', above_since = null,
        last_triggered_at = null, kept_at = now(), waiting_answer = 'low' where id = ${t.id}`;
      return { locale: t.locale, answer, target: low };
    }
  }
  await sql`update trackings set kept_at = now(), waiting_answer = 'keep' where id = ${t.id}`;
  return { locale: t.locale, answer: "keep", target: t.target };
}

/** Whether migration 0049 is applied (the collector and report skip the rule until it is). */
export async function quietTrackingsReady(sql: postgres.Sql): Promise<boolean> {
  return (await sql`select 1 from information_schema.columns where table_name = 'trackings' and column_name = 'waiting_asked_at'`).length > 0;
}

/** Tracking `t` of watcher `w` has been quiet WAITING.quietDays (packages/core/src/waiting.ts lastSignOfLife). */
export const quietSql = (sql: postgres.Sql) => sql`greatest(t.created_at, w.last_seen_at, t.kept_at, (select max(n.sent_at) from notifications n
  where n.tracking_id = t.id and n.status = 'sent' and n.type in ('target_reached', 'store_target'))) < now() - make_interval(days => ${WAITING.quietDays})`;

/** Tracking `t` is not dormant (isDormant): old account trackings and the team's own never are. */
export const notDormantSql = (sql: postgres.Sql) => sql`not exists (select 1 from watchers w where w.id = t.watcher_id and not w.internal and ${quietSql(sql)}
  and (not (w.telegram_chat_id is not null or w.email_confirmed_at is not null)
    or t.waiting_asked_at < now() - make_interval(days => ${WAITING.answerDays})))`;

/**
 * Marks the trackings due a «Всё ещё ждёте?» (waitingAskDue, and Kaspi's price still above the target) as asked and
 * returns them with their channels; the caller queues the messages in the same transaction.
 */
export async function takeWaitingAsks(sql: postgres.Sql | postgres.TransactionSql): Promise<{ id: string; tg: boolean; mail: boolean }[]> {
  const s = sql as postgres.Sql;
  return s<{ id: string; tg: boolean; mail: boolean }[]>`
    update trackings t set waiting_asked_at = now(), bought_code = coalesce(t.bought_code, replace(gen_random_uuid()::text, '-', ''))
    from watchers w
    where w.id = t.watcher_id and not w.internal and t.status = 'active' and t.product_id is not null and t.target_price is not null
      and (w.telegram_chat_id is not null or w.email_confirmed_at is not null)
      and ${quietSql(s)}
      and (t.waiting_asked_at is null or t.waiting_asked_at < now() - make_interval(days => ${WAITING.askAgainDays}))
      and exists (select 1 from product_state ps where ps.product_id = t.product_id and ps.current_min_price > t.target_price)
    returning t.id, w.telegram_chat_id is not null as tg, w.email_confirmed_at is not null as mail`;
}
