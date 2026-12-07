import type postgres from "postgres";

/**
 * Price checks a visitor asks for outside the collector's window (DECISIONS.md 2026-11-09; CLAUDE.md rule 6,
 * migration 0020): only a product a visitor brought that we have never checked, after Turnstile. A small extra on
 * top of the daily budget (the collector's minutes are not touched), paced like every Kaspi request.
 */
export const MANUAL_CHECKS = {
  /**
   * Off since 7 Dec 2026 (the owner, after two 403/429 on the first request, 5 and 6 Dec): the site asks for none and the
   * worker hands any queued one to the collector, which checks visitors' products first in its window. true turns
   * them back on, as they were from 2 Dec (our own request, MANUAL_SOURCE=marketparser for MarketParser).
   */
  enabled: false,
  /** In all, per Almaty day. */
  perDay: 40,
  /** Per visitor (daily-rotating IP hash), per Almaty day. */
  perVisitor: 3,
  /**
   * A 403/429 pauses manual checks for the rest of that Almaty day; they resume the next day at this time, after the
   * collector's window (the owner, 15 Nov 2026: «if kaspi is blocking again. so be it for today … open tomorrow after
   * 2 pm»; it was 7 days).
   */
  resumeAtAlmaty: "14:00",
  /** A check MarketParser failed on is tried this many more times, this many minutes later (the owner, 22 Nov 2026). */
  retries: 1,
  retryMinutes: 5,
} as const;

const almatyToday = (sql: postgres.Sql) => sql`(now() at time zone 'Asia/Almaty')::date`;
const isToday = (sql: postgres.Sql) => sql`(requested_at at time zone 'Asia/Almaty')::date = ${almatyToday(sql)}`;

export type ManualRequest = "queued" | "already" | "day_cap" | "visitor_cap" | "paused";
/** What a manual check is for: a product number, or a queued link whose product the run finds first (migration 0022). */
export type ManualTarget = { externalId: string } | { linkCode: string };

/** When manual checks resume after a block, or null. */
export async function manualPausedUntil(sql: postgres.Sql): Promise<Date | null> {
  const [r] = await sql<{ until: Date | null }[]>`
    select max(((finished_at at time zone 'Asia/Almaty')::date + 1 + ${MANUAL_CHECKS.resumeAtAlmaty}::time) at time zone 'Asia/Almaty') as until
    from manual_checks where status = 'blocked' and finished_at > now() - interval '2 days'`;
  return r?.until && r.until.getTime() > Date.now() ? r.until : null;
}

/** Records a visitor's request within the caps. One open request per product or link; the caps hold under concurrency. */
export async function requestManualCheck(sql: postgres.Sql, target: ManualTarget, requester: string): Promise<ManualRequest> {
  const externalId = "externalId" in target ? target.externalId : null;
  const linkCode = "linkCode" in target ? target.linkCode : null;
  return sql.begin(async (tx) => {
    // One request at a time decides on the caps (a transaction-scoped lock works through the pooler).
    await tx`select pg_advisory_xact_lock(hashtext('manual_checks'))`;
    if (await manualPausedUntil(tx as unknown as postgres.Sql)) return "paused";
    const [open] = await tx`select 1 from manual_checks where status = 'queued'
      and ${externalId ? tx`external_id = ${externalId}` : tx`link_code = ${linkCode}`}`;
    if (open) return "already";
    const [n] = await tx<{ all: number; mine: number }[]>`
      select count(*)::int as all, count(*) filter (where requester = ${requester})::int as mine
      from manual_checks where ${isToday(tx as unknown as postgres.Sql)} and status <> 'collector'`;
    if ((n?.all ?? 0) >= MANUAL_CHECKS.perDay) return "day_cap";
    if ((n?.mine ?? 0) >= MANUAL_CHECKS.perVisitor) return "visitor_cap";
    await tx`insert into manual_checks (external_id, link_code, requester) values (${externalId}, ${linkCode}, ${requester})`;
    return "queued";
  });
}

/** The product page's view of a queued product: is a manual check under way, or did today's caps stop it? */
export async function manualCheckState(sql: postgres.Sql, target: ManualTarget): Promise<"running" | null> {
  const [r] = await sql`select 1 from manual_checks where status = 'queued' and requested_at > now() - interval '30 minutes'
    and ${"externalId" in target
      // A link's check goes on after the link resolved: the product page shows it too.
      ? sql`(external_id = ${target.externalId} or link_code in (select code from short_link_queue where external_id = ${target.externalId}))`
      : sql`link_code = ${target.linkCode}`}`;
  return r ? "running" : null;
}

/** For the worker: open requests, oldest first. */
export async function queuedManualChecks(sql: postgres.Sql, limit = 10) {
  return sql<{ id: number; externalId: string | null; linkCode: string | null }[]>`
    select id, external_id as "externalId", link_code as "linkCode" from manual_checks
    where status = 'queued' and (retry_at is null or retry_at <= now())
    order by requested_at limit ${limit}`;
}

/** The earliest retry still waiting (a queued check whose retry_at is ahead), or null. */
export async function nextManualRetry(sql: postgres.Sql): Promise<Date | null> {
  const [r] = await sql<{ at: Date | null }[]>`select min(retry_at) as at from manual_checks where status = 'queued' and retry_at > now()`;
  return r?.at ?? null;
}

/**
 * MarketParser failed on this check: queued again MANUAL_CHECKS.retryMinutes later while it has retries left ("retry"),
 * else handed to the morning collector ("collector").
 */
export async function retryManualCheck(sql: postgres.Sql, id: number, error: string): Promise<"retry" | "collector"> {
  const [r] = await sql`update manual_checks set attempts = attempts + 1, error = ${error.slice(0, 500)},
      retry_at = now() + make_interval(mins => ${MANUAL_CHECKS.retryMinutes})
    where id = ${id} and attempts < ${MANUAL_CHECKS.retries} returning id`;
  if (r) return "retry";
  await finishManualCheck(sql, id, "collector", error);
  return "collector";
}

export async function finishManualCheck(sql: postgres.Sql, id: number, status: "done" | "failed" | "blocked" | "collector", error: string | null = null) {
  await sql`update manual_checks set status = ${status}, finished_at = now(), error = ${error?.slice(0, 500) ?? null} where id = ${id}`;
}

/** /admin: today's manual checks and the pause. */
export async function manualToday(sql: postgres.Sql) {
  const [r] = await sql<{ requested: number; done: number; failed: number }[]>`
    select count(*) filter (where status <> 'collector')::int as requested, count(*) filter (where status = 'done')::int as done,
           count(*) filter (where status in ('failed', 'blocked'))::int as failed
    from manual_checks where ${isToday(sql)}`;
  return { ...r!, cap: MANUAL_CHECKS.perDay, pausedUntil: await manualPausedUntil(sql) };
}
