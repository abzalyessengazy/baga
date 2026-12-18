/**
 * One daily collection run inside Kaspi's robots.txt visit window (04:00–08:45 UTC; we use 04:01–08:42), one request per ≥10 s (5 s on 14–15 Nov 2026 only, ended by a 403/429):
 * fetch visitor requests first, then check due products (offers only; product page weekly), then queued seed
 * products; poll for new visitor requests until the window closes; evaluate alerts; send the first price and
 * target alerts to Telegram right after each check, queued emails at the end. Started by .github/workflows/collect.yml at 03:50 UTC; waits for 04:01.
 */
import { createKaspiClient, buildSnapshot, KaspiHttpError, KaspiParseError, KaspiRequestRefused, canonicalProductUrl, parseKaspiUrl, queuedLinkUrl, variantLinkCode } from "@baga/kaspi";
import { queuedManualChecks, finishManualCheck, nextManualRetry, retryManualCheck, manualPausedUntil, MANUAL_CHECKS, cityChecksDue, saveCityPrice } from "@baga/db";
import { createMarketParser, snapshotOf, MarketParserError } from "./marketparser";
import { refreshPages, checkedSince } from "./siteRefresh";
import { renderStoreTargetTelegram, renderStoreTargetEmail, renderStoreTargetPush, type StoreTargetMessage } from "./storeTarget";
import { notDormantSql, quietTrackingsReady, takeWaitingAsks } from "@baga/db";
import { pushSubscriptionsOf, pushWorked, dropPushSubscription, storeTargetInfo, recordCaughtDrops, recordStoreCaught, moveBotVisits } from "@baga/db";
import { accessCodeFor, dropUnusedKeys, saveSnapshot, claimNotifications, startSend, markSent, markFailed, tidyDeliveries, connectionOptions, requestProduct, attachShortLinkTrackings, weekMovers, dayMoves, stillMoving, weeklyChannelData, storesChannelData } from "@baga/db";
import {
  evaluateAlert, isQuietProduct, VIEWED, priorityFor, newProductTurn, isStablePrice, isCalmPrice, isSteadyPrice, intervalFor, laterVariants, CALM, STABLE, STEADY, INTERVAL_MINUTES, PRIORITY_ORDER, USER_INTEREST, CATALOG, SEED_MIN_PRICE, backoffMinutes, isSuspiciousJump, type TrackingAlertState,
  KASPI_CRAWL_DELAY_MS, CITIES, CITY_CHECKS, REFERENCE_CITY, type City, isCityDependent, isInVisitWindow, isManualCheckTime, needsPageRefresh, msUntilVisitWindow, targetForDrop, almatyDay, runningSale, type Priority, mayExplore, PARKED_MINUTES, WAITING, digestSendHour, CHEAP,
} from "@baga/core";
import postgres from "postgres";
import { randomBytes } from "node:crypto";
import { env } from "./env";
import { CircuitBreaker, CityBreaker } from "./breaker";
import { renderAlertEmail, renderBoughtEmail, renderWaitingEmail, sendViaResend } from "./email";
import { renderTelegramAlert, renderTelegramBoughtAsk, renderTelegramWaitingAsk, sendTelegram, sendTelegramCard, DeliveryError, chatGone, type TelegramButton } from "./telegram";
import { renderChannelPost, renderDailyPost, renderWeeklyPost, renderStoresPost, isWeeklyDay, isStoresDay, pickForChannel, sendChannelPost, CHANNEL } from "./channel";
import { renderPushAlert, sendPush } from "./push";

const sql = postgres(env.databaseUrl(), { max: 2, ...connectionOptions(env.databaseUrl()) });
/**
 * `--manual` (DECISIONS.md 2026-11-09, 2026-11-17, 2026-12-02; CLAUDE.md rule 6): the products visitors asked for
 * outside the window (manual_checks, at most 40 a day), started by .github/workflows/manual.yml when a visitor asks.
 * Since 2 Dec 2026 our own single request again (runManualKaspi; the owner: MarketParser's trial is used up and its
 * plans cost too much for a few checks a day): the same client, pacing and User-Agent with "; user-requested check".
 * The first 403/429 pauses manual checks until 14:00 Almaty the next day (MANUAL_CHECKS.resumeAtAlmaty); the visitor
 * then sees «Товар добавлен в BAĞA», sets a price and gets the first one from the collector. MANUAL_SOURCE=marketparser
 * switches back to MarketParser (runManual's second half).
 */
const MANUAL = process.argv.includes("--manual");
const MANUAL_VIA_MP = MANUAL && process.env.MANUAL_SOURCE?.trim() === "marketparser";
// Every request this run makes (page, offers, re-checks, alert confirmations) goes through this gate.
// The last word before each request, after its pacing wait: nothing is sent once the breaker is open or the window
// (04:01–08:42 UTC) has closed, whatever the caller planned.
const breaker = new CircuitBreaker();
const cityBreaker = new CityBreaker();
// Every request that passes the guard is sent: counted for collection_runs.requests (migration 0017).
let requests = 0;
const kaspi = createKaspiClient({
  ...(MANUAL ? { userAgent: `${process.env.KASPI_USER_AGENT ?? "BAGA price history bot (+contact: hello@bagaapp.com)"}; user-requested check` } : {}),
  // The pacing (robots.txt's 10 s; the 5 s test of 14–15 Nov ended on a 403/429) plus 0.2 s, no random extra (DECISIONS.md 2026-11-10 "More checks from the same rules":
  // the 0-2 s jitter cost ~8% of the day's requests and protected nothing). Gaps are measured start to start.
  minIntervalMs: KASPI_CRAWL_DELAY_MS + 200, jitterMs: 0,
  beforeRequest: () => {
    if (breaker.openReason) throw new KaspiRequestRefused(breaker.openReason);
    // Manual mode through MarketParser never asks Kaspi itself (DECISIONS.md 2026-11-17).
    if (MANUAL_VIA_MP) throw new KaspiRequestRefused("manual checks go through MarketParser");
    if (MANUAL ? !isManualCheckTime(new Date()) : !isInVisitWindow(new Date(), 0))
      throw new KaspiRequestRefused(MANUAL ? "inside the collector's minutes" : "outside the visit window");
    requests++;
  },
});

// Worst case for one product: page + offers + suspicious re-check + alert confirmation = 4 requests ≈ 48 s.
// Stop starting new products when less than this remains, so no request lands after 08:42 UTC.
const WINDOW_MARGIN_MS = 60_000;
const inWindow = () => isInVisitWindow(new Date(), WINDOW_MARGIN_MS);

type DueRow = {
  product_id: number; external_id: string; slug: string | null; fail_count: number; interval_minutes: number;
  current_min_price: number | null; title: string; image_url: string | null; category_path: string[];
  page_checked_at: Date | null; priority: Priority;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Product pages are cached for a day (DECISIONS.md 2026-11-17 "Fewer cache writes"): every few minutes, and at the
// end of a run, the site hears which products were checked, so their pages show the new check on the next visit.
let refreshedUpTo = new Date();
// /drops is cached for a day: rebuilt once an hour while products are checked, and when the run ends (audit 20 Nov 2026).
let dropsRefreshedAt = 0;
async function refreshSite(force = false) {
  if (!force && Date.now() - refreshedUpTo.getTime() < 5 * 60_000) return;
  const from = refreshedUpTo;
  refreshedUpTo = new Date();
  const ids = await checkedSince(sql, new Date(from.getTime() - 60_000)).catch(() => []);
  const drops = !MANUAL && (force || (ids.length > 0 && Date.now() - dropsRefreshedAt >= 60 * 60_000));
  if (drops) dropsRefreshedAt = Date.now();
  const n = await refreshPages(env.siteUrl(), env.telegramBotToken(), ids, fetch, drops ? ["drops"] : []);
  if (ids.length) console.log(`site refresh: ${n} of ${ids.length} product pages`);
}

/**
 * Manual mode (DECISIONS.md 2026-11-17): the visitors' requests go to MarketParser, which checks the Kaspi cards by
 * their product number; BAĞA itself sends no Kaspi request here. A link whose product number we do not know yet, a
 * result for another card or no result at all waits for the collector's morning window ('collector').
 */
async function runManual() {
  const utcMin = () => { const d = new Date(); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
  // New trackings first, at any hour (no Kaspi request): the confirmation card goes out at once.
  const greeted = await greetNewTrackings();
  if (greeted) { await sendQueued(); console.log(JSON.stringify({ greeted })); }
  if (!isManualCheckTime(new Date(), WINDOW_MARGIN_MS)) {
    // Shortly before the blackout ends (08:25–08:50 UTC), wait for it; earlier, the collector takes the products.
    if (utcMin() >= 8 * 60 + 25 && utcMin() < 8 * 60 + 50) {
      const end = new Date(); end.setUTCHours(8, 50, 30, 0);
      console.log(`manual: waiting ${Math.round((end.getTime() - Date.now()) / 1000)} s for the collector's minutes to end`);
      await sleep(end.getTime() - Date.now());
    } else {
      for (const r of await queuedManualChecks(sql, 100)) await finishManualCheck(sql, r.id, "collector", "inside the collector's minutes");
      console.log(JSON.stringify({ manual: "skipped: the collector's minutes; it fetches visitors' products first" }));
      return;
    }
  }
  if (!(await queuedManualChecks(sql, 1)).length) {
    // Every 30 minutes outside the window (manual.yml's schedule): messages whose retry is due go out now, not with the
    // next morning's run (audit 20 Nov 2026). Telegram, email and push only; no Kaspi request.
    await sendQueued();
    console.log(JSON.stringify({ manual: "nothing queued" }));
    return;
  }
  // Manual checks off (MANUAL_CHECKS.enabled, 7 Dec 2026): no Kaspi request; the collector takes what is queued.
  if (!MANUAL_CHECKS.enabled) {
    for (const r of await queuedManualChecks(sql, 100)) await finishManualCheck(sql, r.id, "collector", "manual checks are off");
    await sendQueued();
    console.log(JSON.stringify({ manual: "off: the collector checks them in its window" }));
    return;
  }
  if (!MANUAL_VIA_MP) return runManualKaspi();
  const mpKey = process.env.MARKETPARSER_API_KEY?.trim();
  const mpCampaign = process.env.MARKETPARSER_CAMPAIGN_ID?.trim();
  if (!mpKey || !mpCampaign) {
    for (const r of await queuedManualChecks(sql, 100)) await finishManualCheck(sql, r.id, "collector", "MarketParser is not set up");
    console.log(JSON.stringify({ manual: "MarketParser is not set up: the collector checks them in its window" }));
    return;
  }
  const mp = createMarketParser(mpKey, mpCampaign);

  const [run] = await sql<{ id: number }[]>`insert into collection_runs (runner) values ('manual') returning id`;
  const runId = run!.id;
  let done = 0, waiting = 0, failed = 0, retried = 0;
  let aborted: string | null = null;
  /** MarketParser failed a check twice: it went to the collector (the run turns red). */
  let gaveUp: string | null = null;
  let idleSince = Date.now();
  const deadline = Date.now() + 20 * 60_000;
  // A batch can take up to 10 minutes to come back: none is submitted later than 11 minutes before the blackout
  // (audit 20 Nov 2026), so its result is saved before 03:55 UTC.
  while (!aborted && Date.now() < deadline && isManualCheckTime(new Date(), 11 * 60_000)) {
    const rows = await queuedManualChecks(sql, MANUAL_CHECKS.perDay);
    if (!rows.length) {
      // A retry due before this run ends: wait for it (22 Nov 2026), instead of leaving it to the next scheduled run.
      const retry = await nextManualRetry(sql);
      if (retry && retry.getTime() < deadline) { await sleep(Math.max(5_000, Math.min(retry.getTime() - Date.now() + 1_000, 60_000))); continue; }
      if (Date.now() - idleSince > 90_000) break; // stay a little for requests made while this run started
      await sleep(15_000);
      continue;
    }
    const batch: { id: number; q: Queued }[] = [];
    for (const r of rows) {
      let externalId = r.externalId;
      if (r.linkCode) {
        const [link] = await sql<{ status: string; external_id: string | null }[]>`
          select status, external_id from short_link_queue where code = ${r.linkCode}`;
        if (!link || link.status === "failed") { await finishManualCheck(sql, r.id, "failed", "link failed"); failed++; continue; }
        if (link.status !== "resolved" || !link.external_id) {
          await finishManualCheck(sql, r.id, "collector", "the link waits for the collector"); waiting++; continue;
        }
        externalId = link.external_id;
      }
      if (!externalId) { await finishManualCheck(sql, r.id, "failed", "no product number"); failed++; continue; }
      const [have] = await sql`select 1 from products where external_id = ${externalId}`;
      if (have) { await finishManualCheck(sql, r.id, "done", "already collected"); continue; }
      const [q] = await sql<Queued[]>`select external_id, slug, source, min_price from seed_queue
        where external_id = ${externalId} and status = 'pending'`;
      if (!q) { await finishManualCheck(sql, r.id, "failed", "not in the queue"); failed++; continue; }
      if (!batch.some((b) => b.q.external_id === q.external_id)) batch.push({ id: r.id, q });
      else await finishManualCheck(sql, r.id, "done", "same product in this batch");
    }
    if (batch.length) {
      try {
        const reportId = await mp.checkProducts(batch.map((b) => ({ externalId: b.q.external_id, name: b.q.slug || b.q.external_id })));
        let finished = false;
        for (const until = Date.now() + 10 * 60_000; Date.now() < until; ) {
          await sleep(10_000);
          const r = await mp.report(reportId);
          if (r.isSuccessfullyFinished) { finished = true; break; }
          if (r.status === "ERROR") throw new MarketParserError(`report ${reportId} failed`);
        }
        if (!finished) throw new MarketParserError(`report ${reportId} did not finish in 10 minutes`);
        const results = new Map((await mp.results(reportId)).map((p) => [p.ourId ?? "", p]));
        const names = [...new Set([...results.values()].flatMap((p) => p.offers.map((o) => o.shopName?.trim()).filter(Boolean)))];
        const knownRows = names.length ? await sql<{ external_id: string; name: string; rating: number | null; reviews: number | null }[]>`
          select distinct on (name) external_id, name, rating, reviews from sellers
          where name = any(${names}) and external_id not like 'name:%' order by name, id desc` : [];
        const known = new Map(knownRows.map((s) => [s.name, { externalId: s.external_id, name: s.name, rating: s.rating, reviews: s.reviews }]));
        for (const b of batch) {
          const res = results.get(b.q.external_id);
          const got = res ? snapshotOf(res, b.q.external_id, known) : { skip: "no result" };
          if ("skip" in got) {
            // MarketParser's own failure is tried once more 5 minutes later; anything else (another card, no offers) would
            // only fail again. The seed_queue row stays: the collector checks the product itself in its window.
            const transient = got.skip === "MarketParser error" || got.skip === "no result";
            if (transient && (await retryManualCheck(sql, b.id, `MarketParser: ${got.skip}`)) === "retry") { retried++; continue; }
            if (transient) gaveUp = `MarketParser: ${got.skip}`;
            if (!transient) await finishManualCheck(sql, b.id, "collector", `MarketParser: ${got.skip}`);
            waiting++; continue;
          }
          const { productId } = await saveSnapshot(sql, got.snap, b.q.slug ?? got.slug, runId, { pageFetched: false, source: "marketparser" });
          await sql`update products set last_viewed_at = now() where id = ${productId}`;
          await afterSave(productId, b.q.external_id, got.snap.minPrice, got.snap.offers[0]?.sellerName ?? null);
          await reschedule(productId, got.snap.minPrice);
          // MarketParser has no product page (photo, category, Kaspi's title): due at once, so the next Kaspi window
          // fetches it first. 19 Nov 2026: 18 h after an evening check fell just past the window, and 17 products went a
          // day and a half with no photo and one price.
          await sql`update collection_schedule set next_check_at = now() where product_id = ${productId}`;
          await sql`delete from seed_queue where external_id = ${b.q.external_id}`;
          await finishManualCheck(sql, b.id, "done"); done++;
        }
      } catch (e) {
        // No answer in time, or the report failed: each check is tried once more 5 minutes later (22 Nov 2026: one
        // timeout sent a visitor's product to the next morning), then goes to the collector.
        const why = `MarketParser: ${String(e).slice(0, 300)}`;
        for (const b of batch) {
          if ((await retryManualCheck(sql, b.id, why)) === "retry") retried++;
          else { gaveUp = why; waiting++; }
        }
      }
    }
    idleSince = Date.now();
  }
  aborted ??= gaveUp;
  await sql`update collection_runs set finished_at = now(), checked = ${done}, changed = 0,
    failed = ${failed}, aborted_reason = ${aborted}, requests = 0 where id = ${runId}`;
  await sendQueued();
  await refreshSite(true);
  const left = await mp.remainingUnits().catch(() => null);
  console.log(JSON.stringify({ manual: true, source: "marketparser", runId, done, waiting, failed, retried, aborted, marketParserChecksLeft: left }));
  if (aborted) { console.log(`::error::manual checks via MarketParser stopped: ${aborted}`); process.exitCode = 1; }
}

/**
 * Manual checks with our own request (DECISIONS.md 2026-11-09, restored 2 Dec 2026): one product a visitor asked for,
 * at robots.txt's pace, outside the collector's minutes, within the 40-a-day and 3-per-visitor caps. The first
 * 403/429 stops the run and pauses manual checks until 14:00 Almaty the next day; no proxy, no other network.
 */
async function runManualKaspi() {
  const paused = await manualPausedUntil(sql);
  if (paused) {
    for (const r of await queuedManualChecks(sql, 100)) await finishManualCheck(sql, r.id, "collector", "manual checks paused after a 403/429");
    await sendQueued();
    console.log(JSON.stringify({ manual: `paused until ${paused.toISOString()} after a 403/429: the collector checks them in its window` }));
    return;
  }
  const [run] = await sql<{ id: number }[]>`insert into collection_runs (runner) values ('manual') returning id`;
  const runId = run!.id;
  // Store runs pause while a manual run is open (CLAUDE.md rule 6a: never in parallel with a Kaspi request); give a
  // store request already under way time to finish.
  await sleep(12_000);
  let done = 0, failed = 0;
  let idleSince = Date.now();
  const deadline = Date.now() + 20 * 60_000;
  while (!breaker.openReason && Date.now() < deadline && isManualCheckTime(new Date(), WINDOW_MARGIN_MS)) {
    const rows = await queuedManualChecks(sql);
    if (!rows.length) {
      if (Date.now() - idleSince > 90_000) break; // stay a little for requests made while this run started
      await sleep(15_000);
      continue;
    }
    for (const r of rows) {
      if (breaker.openReason || !isManualCheckTime(new Date(), WINDOW_MARGIN_MS)) break;
      // A queued link (phone links to clothes and shoes, or a short link Kaspi did not answer from the website):
      // find its product number first, 1-2 requests (migration 0022).
      let externalId = r.externalId;
      if (r.linkCode) {
        const [link] = await sql<{ code: string; path: string; status: string; external_id: string | null }[]>`
          select code, path, status, external_id from short_link_queue where code = ${r.linkCode}`;
        if (!link || link.status === "failed") { await finishManualCheck(sql, r.id, "failed", "link failed"); failed++; continue; }
        const found = link.status === "resolved" ? link.external_id : await resolveLink(link);
        if (found === "refused") break;
        if (!found) {
          await finishManualCheck(sql, r.id, breaker.blocked > 0 ? "blocked" : "failed", breaker.openReason ?? "link did not resolve");
          failed++; continue;
        }
        externalId = found;
      }
      if (!externalId) { await finishManualCheck(sql, r.id, "failed", "no product number"); failed++; continue; }
      const [have] = await sql`select 1 from products where external_id = ${externalId}`;
      if (have) { await finishManualCheck(sql, r.id, "done", "already collected"); continue; }
      const [q] = await sql<Queued[]>`select external_id, slug, source, min_price from seed_queue
        where external_id = ${externalId} and status = 'pending'`;
      if (!q) { await finishManualCheck(sql, r.id, "failed", "not in the queue"); failed++; continue; }
      if (await addQueued(q, runId)) {
        // Pharmacy and baby care: the other cities' sellers too, so a visitor outside Almaty sees their city today.
        const [p] = await sql<{ id: number; category_path: string[] }[]>`select id, category_path from products where external_id = ${externalId}`;
        if (p && isCityDependent(p.category_path)) await checkCities(runId, 3, p.id);
        await finishManualCheck(sql, r.id, "done"); done++;
      }
      else if (breaker.blocked > 0) { await finishManualCheck(sql, r.id, "blocked", breaker.openReason); failed++; }
      else { await finishManualCheck(sql, r.id, "collector", "fetch failed; the collector tries again in its window"); failed++; }
    }
    idleSince = Date.now();
  }
  // Blocked: what is still queued waits for the collector's window, and the pause stops new requests until 14:00
  // Almaty tomorrow (the website then shows «Товар добавлен в BAĞA» and similar products, no check under way).
  if (breaker.blocked > 0) for (const r of await queuedManualChecks(sql, 100)) await finishManualCheck(sql, r.id, "collector", "manual checks paused after a 403/429");
  const aborted = breaker.openReason;
  await sql`update collection_runs set finished_at = now(), checked = ${breaker.checked}, changed = 0,
    failed = ${breaker.failed}, aborted_reason = ${aborted}, requests = ${requests} where id = ${runId}`;
  await sendQueued();
  await refreshSite(true);
  console.log(JSON.stringify({ manual: true, source: "kaspi", runId, requests, done, failed, aborted }));
  // A block on a manual check is not a failed job (the owner, 15 Nov: no GitHub failure emails for it): the run did
  // what rule 6 says, and the owner report lists it under «Needs you».
  if (aborted) console.log(`::warning::manual checks stopped: ${aborted}`);
}

async function main() {
  // Link scanners out of the visit counts, on every run (moveBotVisits; the owner, 30 Nov 2026). Never stops a run.
  try { const bots = await moveBotVisits(sql); if (bots) console.log(JSON.stringify({ botVisitsMoved: bots })); }
  catch (e) { console.log(`bot visits not moved: ${(e as Error).message}`); }
  // Quiet trackings (migration 0049): off until the migration is applied.
  quietReady = await quietTrackingsReady(sql).catch(() => false);
  if (MANUAL) return runManual();
  // Messages only, no Kaspi request: right after the store run (its «ваша цена есть на …» messages, migration 0040).
  if (process.argv.includes("--send")) { await sendQueued(); return; }
  // The day's channel post only, no Kaspi request: for a day the post did not go (18 Dec 2026). Run it once.
  if (process.argv.includes("--post")) {
    const [last] = await sql<{ id: number }[]>`select id::int from collection_runs where finished_at is not null and aborted_reason is null
      and checked > 0 order by id desc limit 1`;
    if (last) await postToChannel(last.id);
    return;
  }
  const wait = msUntilVisitWindow(new Date());
  if (wait > env.windowWaitMaxMs()) {
    console.log(JSON.stringify({ skipped: "outside collection window (04:01-08:42 UTC)", opensInMinutes: Math.round(wait / 60_000) }));
    await cleanUp();
    await sendQueued(); // Telegram and email only, no Kaspi requests
    return;
  }
  if (wait > 0) {
    console.log(`waiting ${Math.ceil(wait / 1000)} s for Kaspi visit window`);
    await new Promise((r) => setTimeout(r, wait));
  }

  // A 403/429 stops the day, not only its run (rule 6; audit 20 Nov 2026): the backup triggers every 20 minutes
  // started a fresh breaker. A run of today that was blocked: no Kaspi request until tomorrow's window.
  const [blocked] = await sql<{ at: Date }[]>`select started_at as at from collection_runs
    where runner <> 'manual' and aborted_reason like 'blocked%' and started_at >= date_trunc('day', now()) limit 1`;
  if (blocked) {
    console.log(JSON.stringify({ skipped: "Kaspi blocked an earlier run today: no request until tomorrow's window", blockedRunStarted: blocked.at }));
    console.log("::warning::Kaspi blocked an earlier run today; this run sent no request");
    await cleanUp();
    await sendQueued(); // Telegram and email only, no Kaspi requests
    return;
  }
  const [run] = await sql<{ id: number }[]>`insert into collection_runs (runner) values (${env.runner()}) returning id`;
  await cleanUp();
  await sendQueued(); // the full round once at the start: retries and asks left from yesterday go out first
  // A visitor's product that failed three times today gets three more tries tomorrow, for two weeks (3 Nov 2026:
  // a MacBook used up its tries on a parser bug fixed the same day and was never asked for again).
  await sql`update seed_queue set attempts = 0 where source = 'visitor' and status = 'pending' and attempts >= 3
    and added_at > now() - interval '14 days'`;
  const runId = run!.id;
  await loadVariants();
  let changed = 0;
  let seeded = 0;
  const tried = new Set<string>(); // each queued product gets at most one attempt per run

  // Order on every turn (DECISIONS.md, 2026-11-05 "What people want is checked first"): new products someone tracks,
  // then due tracked products (lane 0), then other products visitors pasted, then products people opened since their
  // last check (lane 1), then catalog enrichment (lane 2), with new seed products taking a fixed share of the requests
  // in between (growCatalog, DECISIONS.md 2026-11-06). When there is nothing to do, poll for new visitor requests.
  // Called before every product, so a visitor waits for at most one product in progress, not a whole chunk.
  async function serveVisitors(): Promise<boolean> {
    await refreshSite();
    const links = await resolveShortLinks();
    let visitors = await nextQueued("visitor", tried, true);
    if (!visitors.length && !(await watchedDue())) visitors = await nextQueued("visitor", tried, false);
    for (const q of visitors) {
      if (breaker.openReason || !inWindow()) break;
      tried.add(q.external_id);
      if (await addQueued(q, runId)) seeded++;
    }
    return links > 0 || visitors.length > 0;
  }

  // New products get their share of the requests (newProductTurn), between re-checks, so re-checks can never take
  // the whole window (6 Nov 2026: the catalog grew by 4). A due tracked product still goes first.
  let newRequests = 0;
  let seedsLeft = true;
  async function growCatalog() {
    while (seedsLeft && newProductTurn(newRequests, requests) && !breaker.openReason && inWindow()) {
      if (await watchedDue()) return;
      const [q] = await nextQueued("seed", tried);
      if (!q) { seedsLeft = false; return; }
      tried.add(q.external_id);
      const before = requests;
      if (await addQueued(q, runId)) seeded++;
      newRequests += Math.max(1, requests - before);
    }
  }

  // Products due in the next 24 h (tomorrow's window), parked ones aside: the brake on exploring.
  let explored = 0;
  const dueNextDay = async () => (await sql<{ n: number }[]>`select count(*)::int as n from collection_schedule cs
    join products p on p.id = cs.product_id and p.status = 'active'
    where cs.next_check_at < now() + interval '24 hours' and cs.interval_minutes < ${PARKED_MINUTES}`)[0]!.n;

  // The request count is saved as the run goes, so a crashed or cancelled run keeps it.
  let savedRequests = -1;
  const saveRequests = async () => {
    if (requests === savedRequests) return;
    await sql`update collection_runs set requests = ${requests} where id = ${runId}`;
    savedRequests = requests;
  };
  while (!breaker.openReason && inWindow()) {
    await saveRequests();
    if (await serveVisitors()) continue;
    if (await checkCities(runId, 1)) continue;
    const due = await claimDue(env.chunkSize());
    if (due.length) {
      for (const row of due) {
        if (!breaker.openReason && inWindow()) await serveVisitors();
        if (breaker.openReason || !inWindow()) { await release(row.product_id); continue; }
        if (await checkProduct(row, runId)) changed++;
        await growCatalog();
      }
      continue;
    }
    // Spare time: new seed products, under the run cap and while tomorrow's checks still fit (EXPLORE, 19 Nov 2026).
    const seeds = mayExplore(explored, await dueNextDay()) ? await nextQueued("seed", tried) : [];
    if (seeds.length) {
      for (const q of seeds) {
        if (!breaker.openReason && inWindow()) await serveVisitors();
        if (breaker.openReason || !inWindow() || !mayExplore(explored, 0)) break;
        tried.add(q.external_id);
        if (await addQueued(q, runId)) { seeded++; explored++; }
      }
      continue;
    }
    await new Promise((r) => setTimeout(r, env.idlePollMs()));
  }

  await sendQueued();
  await refreshSite(true);
  const aborted = breaker.openReason;
  await sql`update collection_runs set finished_at = now(), checked = ${breaker.checked}, changed = ${changed},
    failed = ${breaker.failed}, aborted_reason = ${aborted}, requests = ${requests} where id = ${runId}`;
  const [left] = await sql<{ due: number; queued: number }[]>`
    select (select count(*)::int from collection_schedule where next_check_at <= now() and fail_count < 10) as due,
           (select count(*)::int from seed_queue where status = 'pending' and attempts < 3) as queued`;
  console.log(JSON.stringify({ runId, requests, checked: breaker.checked, changed, seeded, explored, failed: breaker.failed, aborted, stillDue: left?.due, stillQueued: left?.queued }));
  if (!aborted) await postToChannel(runId).catch((e) => console.error(`channel post: ${e}`));
  const hc = env.healthcheckUrl();
  if (hc) await fetch(aborted ? `${hc}/fail` : hc, { method: "POST", body: aborted ?? "ok" }).catch(() => {});
  if (aborted) process.exitCode = 2;
}

/**
 * Short links the website could not resolve (Kaspi does not answer Vercel), and variant links (clothes, shoes):
 * one non-following GET of https://l.kaspi.kz or https://kaspi.kz/shop/p/-<code>/ + the validated path each, then
 * the product is queued as a visitor request. A short link that points to a variant link takes one more GET.
 */
async function resolveShortLinks(): Promise<number> {
  const rows = await sql<{ code: string; path: string }[]>`
    select code, path from short_link_queue where status = 'pending' and attempts < 3 order by added_at limit 5`;
  for (const r of rows) if ((await resolveLink(r)) === "refused") break;
  return rows.length;
}

/**
 * One queued link: finds the product number and queues the product as a visitor request. Returns the product
 * number, null when the link failed, or "refused" when the request was not sent (the link keeps its tries).
 */
async function resolveLink(r: { code: string; path: string }): Promise<string | null | "refused"> {
  try {
    let target = await kaspi.resolveShortLink(queuedLinkUrl(r.path));
    const variant = target ? variantLinkCode(target) : null;
    if (variant) target = await kaspi.resolveShortLink(queuedLinkUrl(variant.path));
    const p = target ? parseKaspiUrl(target) : null;
    if (!p?.ok) {
      await sql`update short_link_queue set status = 'failed', attempts = attempts + 1, last_error = ${`points to ${target}`.slice(0, 500)} where code = ${r.code}`;
      return null;
    }
    await requestProduct(sql, p.productId, p.slug, 10_000);
    await sql`update short_link_queue set status = 'resolved', external_id = ${p.productId}, slug = ${p.slug}, resolved_at = now() where code = ${r.code}`;
    // Prices set on the waiting page move onto the product (migration 0009).
    await attachShortLinkTrackings(sql, r.code, p.productId);
    breaker.record(true);
    return p.productId;
  } catch (e) {
    if (e instanceof KaspiRequestRefused) return "refused";
    const http = e instanceof KaspiHttpError ? e : null;
    breaker.record(false, http?.isBlocking ?? false, e instanceof KaspiParseError, e);
    await sql`update short_link_queue set attempts = attempts + 1, last_error = ${String(e).slice(0, 500)},
      status = case when attempts + 1 >= 3 then 'failed' else 'pending' end where code = ${r.code}`;
    console.error(`short link ${r.code}: ${e}`);
    return null;
  }
}

/**
 * Prices by city (DECISIONS.md 2026-11-10, migration 0023): for pharmacy and baby-care goods, one sellers request per
 * other city, at most once in CITY_CHECKS.recheckHours, at most CITY_CHECKS.maxPerRun in a run. Same pacing,
 * breaker and window as every request. Returns how many requests were sent.
 */
let cityRequests = 0;
const cityTried = new Set<string>();
async function checkCities(runId: number, limit: number, onlyProduct?: number): Promise<number> {
  const room = Math.min(limit, CITY_CHECKS.maxPerRun - cityRequests);
  if (room <= 0) return 0;
  let sent = 0;
  // Each product and city at most once a run, also when the request failed (rule 7; audit 20 Nov 2026: a failure wrote
  // nothing, so the same pair came back on every idle turn).
  const due = (await cityChecksDue(sql, room + cityTried.size, onlyProduct)).filter((r) => !cityTried.has(`${r.productId}:${r.city}`)).slice(0, room);
  for (const r of due) {
    if (breaker.openReason || cityBreaker.stopped) break;
    cityTried.add(`${r.productId}:${r.city}`);
    try {
      const offers = await kaspi.fetchOffers(r.externalId, 50, CITIES[r.city]);
      await saveCityPrice(sql, r.productId, r.city, offers, runId);
      breaker.record(true);
      cityBreaker.record(true);
      // Trackings in this city are judged by its prices (migration 0028), as Almaty's are after a product check.
      const cheapest = [...offers].sort((a, b) => a.price - b.price)[0];
      await afterSave(r.productId, r.externalId, cheapest?.price ?? null, cheapest?.sellerName ?? null, r.city);
    } catch (e) {
      if (e instanceof KaspiRequestRefused) break;
      const http = e instanceof KaspiHttpError ? e : null;
      // A 403/429 stops the whole run (rule 6); any other city failure counts only against the city checks.
      if (http?.isBlocking) breaker.record(false, true);
      cityBreaker.record(false);
      console.error(`city ${r.city} ${r.externalId}: ${e}`);
      if (cityBreaker.stopped) console.log(`::warning::city checks stopped for this run: ${cityBreaker.failed} of ${cityBreaker.tried} failed; product checks go on`);
    }
    sent++;
    cityRequests++;
  }
  return sent;
}

/**
 * Queue lanes, worked out from live data on every claim (queueLane in packages/core/src/schedule.ts; DECISIONS.md,
 * 2026-11-05 "What people want is checked first"): 0 = tracked (due by its tier or USER_INTEREST.trackedMaxAgeMin after
 * its last check), 1 = opened by a person since its last check and not checked today, 2 = catalog enrichment by its tier.
 * A stale stored priority can never hold back a product someone wants.
 */
/**
 * A tracking whose person can get an alert: Telegram, a confirmed email or browser notifications, the team's own, or
 * an old account tracking (no watcher). Only these make a product tracked/hot and checked daily (security audit,
 * 20 Nov 2026: tracking needs no bot check, so trackings nobody can be alerted about must not spend Kaspi requests).
 */
const canAlert = () => sql`(t.watcher_id is null or exists (select 1 from watchers w where w.id = t.watcher_id and (w.internal
  or w.telegram_chat_id is not null or w.email_confirmed_at is not null
  or exists (select 1 from push_subscriptions ps where ps.watcher_id = w.id))))`;
/**
 * Trackings nobody comes back to (packages/core/src/waiting.ts, 3 Dec 2026): a dormant tracking no longer makes its
 * product tracked/hot; it still alerts whenever a check sees its target. Off until migration 0049 is applied.
 */
let quietReady = false;
const notDormant = () => quietReady ? notDormantSql(sql) : sql`true`;
const lanes = () => sql`
  select cs.product_id, cs.priority, cs.next_check_at,
    case
      when exists (select 1 from trackings t where t.product_id = cs.product_id and t.status = 'active' and ${canAlert()} and ${notDormant()}) then 0
      when p.last_viewed_at > now() - make_interval(days => ${USER_INTEREST.viewedWithinDays})
        and p.last_viewed_at > coalesce(s.last_checked_at, '-infinity')
        and (s.last_checked_at is null
          or (s.last_checked_at at time zone 'Asia/Almaty')::date < (now() at time zone 'Asia/Almaty')::date) then 1
      else 2 end as lane,
    coalesce(s.last_checked_at, '-infinity') as last_checked_at, cs.interval_minutes, cs.fail_count
  from collection_schedule cs join products p on p.id = cs.product_id left join product_state s on s.product_id = cs.product_id
  where p.status = 'active' and cs.fail_count < 10 and (cs.locked_until is null or cs.locked_until < now())`;
// A failing product (fail_count > 0) waits for its retry time in every lane (queueLane).
const isDue = () => sql`(l.next_check_at <= now() or (l.fail_count = 0 and (l.lane = 1
  or (l.lane = 0 and l.last_checked_at <= now() - make_interval(mins => least(l.interval_minutes, ${USER_INTEREST.trackedMaxAgeMin}))))))`;

/**
 * Claims due rows: lane first, then the tier (PRIORITY_ORDER), then the longest overdue, so when the day's requests
 * run short the catalog slips, never a product someone wants. locked_until stops an overlapping run from taking it.
 */
function claimDue(limit: number) {
  return sql<DueRow[]>`
    update collection_schedule cs set locked_until = now() + interval '45 minutes'
    from products p left join product_state s on s.product_id = p.id
    where cs.product_id = p.id and cs.product_id in (
      select l.product_id from (${lanes()}) l join collection_schedule c on c.product_id = l.product_id
      where ${isDue()}
      order by l.lane, array_position(${sql.array(PRIORITY_ORDER)}::text[], l.priority), l.next_check_at
      limit ${limit} for update of c skip locked)
    returning cs.product_id, p.external_id, p.slug, cs.fail_count, cs.interval_minutes, s.current_min_price,
              p.title, p.image_url, p.category_path, p.page_checked_at, cs.priority`;
}

/** Due products someone tracks, not yet claimed: while there are any, a pasted product nobody tracks waits. */
async function watchedDue(): Promise<boolean> {
  const rows = await sql`select 1 from (${lanes()}) l where l.lane = 0 and ${isDue()} limit 1`;
  return rows.length > 0;
}

function release(productId: number) {
  return sql`update collection_schedule set locked_until = null where product_id = ${productId}`;
}

/**
 * Routine check: offers only (1 request); the product page too when it is older than its tier allows (7 or 30
 * days), for unwatched products at most CATALOG.pageRefreshPerRun per run.
 */
let pagesRefreshed = 0;
async function checkProduct(row: DueRow, runId: number): Promise<boolean> {
  try {
    const needPage = needsPageRefresh({ pageCheckedAt: row.page_checked_at, priority: row.priority, refreshedThisRun: pagesRefreshed, now: new Date() });
    if (needPage) pagesRefreshed++;
    const page = needPage
      ? await kaspi.fetchProductPage(row.external_id)
      : { id: row.external_id, title: row.title, imageUrl: row.image_url, categoryPath: row.category_path };
    let offers = await kaspi.fetchOffers(row.external_id);
    const min = offers[0]?.price ?? null;
    if (min !== null && isSuspiciousJump(row.current_min_price, min)) {
      const again = await kaspi.fetchOffers(row.external_id);
      if ((again[0]?.price ?? null) !== min) throw new Error(`unstable price ${min} vs ${again[0]?.price ?? null}`);
      offers = again;
    }
    const snap = buildSnapshot(page, offers);
    const saved = await saveSnapshot(sql, snap, row.slug, runId, { pageFetched: needPage });
    await afterSave(row.product_id, row.external_id, snap.minPrice, snap.offers[0]?.sellerName ?? null);
    await reschedule(row.product_id, snap.minPrice);
    breaker.record(true);
    return saved.priceChanged;
  } catch (e) {
    if (e instanceof KaspiRequestRefused) { await release(row.product_id); return false; } // not sent: no failure
    const http = e instanceof KaspiHttpError ? e : null;
    breaker.record(false, http?.isBlocking ?? false, e instanceof KaspiParseError, e);
    if (http?.isNotFound) await sql`update products set status = 'delisted' where id = ${row.product_id}`;
    const fails = row.fail_count + 1;
    await sql`update collection_schedule set fail_count = ${fails}, last_error = ${String(e).slice(0, 500)},
      locked_until = null, next_check_at = now() + make_interval(mins => ${backoffMinutes(fails, row.interval_minutes)})
      where product_id = ${row.product_id}`;
    console.error(`product ${row.external_id}: ${e}`);
    return false;
  }
}

type Queued = { external_id: string; slug: string | null; source: "seed" | "visitor"; min_price: number | null };

/** Queued rows, oldest first; `tracked` true = only products someone already tracks, false = only the others. */
function nextQueued(source: "seed" | "visitor", tried: Set<string>, tracked?: boolean) {
  const has = sql`exists (select 1 from trackings t where t.external_id = q.external_id and t.status = 'active')`;
  return sql<Queued[]>`
    select q.external_id, q.slug, q.source, q.min_price from seed_queue q
    where q.source = ${source} and q.status = 'pending' and q.attempts < 3 and q.external_id <> all(${sql.array([...tried])})
      ${tracked === undefined ? sql`` : tracked ? sql`and ${has}` : sql`and not ${has}`}
    order by q.added_at limit ${env.chunkSize()}`;
}

/**
 * First fetch of a queued product (page + offers = 2 requests). Seed rows become seed products, unless the row
 * has a min_price (rare categories) and the first price is below it: then the product keeps its observed price
 * but is checked like any product nobody watches.
 */
async function addQueued(q: Queued, runId: number): Promise<boolean> {
  try {
    const snap = await kaspi.fetchSnapshot(q.external_id);
    const { productId } = await saveSnapshot(sql, snap, q.slug, runId);
    const keep = q.min_price === null || (snap.minPrice !== null && snap.minPrice >= q.min_price);
    if (q.source === "seed" && keep) await sql`update products set is_seed = true where id = ${productId}`;
    else await sql`update products set last_viewed_at = now() where id = ${productId}`;
    await afterSave(productId, q.external_id, snap.minPrice, snap.offers[0]?.sellerName ?? null);
    await reschedule(productId, snap.minPrice); // next check in 18 h, not again in this window
    await sql`delete from seed_queue where external_id = ${q.external_id}`;
    breaker.record(true);
    return true;
  } catch (e) {
    if (e instanceof KaspiRequestRefused) return false; // not sent: the row keeps its tries
    const http = e instanceof KaspiHttpError ? e : null;
    breaker.record(false, http?.isBlocking ?? false, e instanceof KaspiParseError, e);
    if (http?.isNotFound) await sql`update seed_queue set status = 'not_found', last_error = ${String(e).slice(0, 500)} where external_id = ${q.external_id}`;
    else await sql`update seed_queue set attempts = attempts + 1, last_error = ${String(e).slice(0, 500)} where external_id = ${q.external_id}`;
    console.error(`queued ${q.source} ${q.external_id}: ${e}`);
    return false;
  }
}

/**
 * Later colour/memory variants of a device already in the catalog (DECISIONS.md, 2026-11-14 "Variants checked less,
 * breadth before depth"), worked out once per run from the titles; a product first seen during the run counts next run.
 */
let variants = new Set<number>();
async function loadVariants() {
  const rows = await sql<{ id: number; title: string; reviews: number | null }[]>`
    select id::int as id, title, kaspi_reviews as reviews from products where status = 'active'`;
  variants = laterVariants(rows);
  console.log(`${variants.size} later colour/memory variants: checked every third day unless tracked or opened lately`);
}

async function reschedule(productId: number, minPrice: number | null) {
  const [t] = await sql<{ n: number; dist: number | null }[]>`
    select count(*)::int as n, min((${minPrice}::int - target_price)::float / target_price * 100) as dist
    from trackings t where t.product_id = ${productId} and t.status = 'active' and ${canAlert()} and ${notDormant()}`;
  // seed_rank: active seed products ahead of this one: priced SEED_MIN_PRICE.premium or more before cheaper ones,
  // then more Kaspi reviews. A product whose reviews are not known yet ranks 0 (daily) until its page is
  // refreshed, and does not push known ones down.
  const premium = SEED_MIN_PRICE.premium;
  const [p] = await sql<{ is_seed: boolean; viewed_days: number | null; seed_rank: number }[]>`
    with x as (
      select p.id, p.is_seed, p.last_viewed_at, p.kaspi_reviews, coalesce(s.current_min_price, 0) >= ${premium} as top
      from products p left join product_state s on s.product_id = p.id where p.id = ${productId})
    select is_seed, extract(day from now() - last_viewed_at)::int as viewed_days,
           case when kaspi_reviews is null then 0 else (select count(*)::int from products o
             left join product_state os on os.product_id = o.id
             where o.is_seed and o.status = 'active' and o.kaspi_reviews is not null
               and ((coalesce(os.current_min_price, 0) >= ${premium}) > x.top
                 or ((coalesce(os.current_min_price, 0) >= ${premium}) = x.top and o.kaspi_reviews > x.kaspi_reviews))) end as seed_rank
    from x`;
  // Daily lows of the last STABLE.days days (this check included): a catalog product whose price has not moved
  // is checked every third day (8 Nov 2026), freeing ~300 requests a day for daily checks of everything else.
  // The last CALM.days days of daily lows, each with its day: STABLE reads the last STABLE.days of them, CALM all
  // (18 Nov 2026: calm for 2+ weeks = weekly; no offers = every 3 days, unless someone tracks it).
  const lows14 = await sql<{ p: number; s: number; old: boolean; ago: number }[]>`
    select min(min_price)::int as p, coalesce(max(offer_count), 0)::int as s, (observed_at at time zone 'Asia/Almaty')::date < (now() at time zone 'Asia/Almaty')::date - ${STABLE.days - 1}::int as old,
           ((now() at time zone 'Asia/Almaty')::date - (observed_at at time zone 'Asia/Almaty')::date)::int as ago
    from price_observations
    where product_id = ${productId} and min_price is not null and observed_at > now() - make_interval(days => ${CALM.days})
    group by (observed_at at time zone 'Asia/Almaty')::date`;
  const lows = lows14.filter((r) => !r.old);
  const priority = priorityFor({
    activeTrackings: t?.n ?? 0, minDistanceToTargetPct: minPrice === null ? null : (t?.dist ?? null),
    isSeed: p?.is_seed ?? false, lastViewedDaysAgo: p?.viewed_days ?? null, seedRank: p?.seed_rank ?? 0,
    stable: isStablePrice(lows.map((r) => r.p)),
  });
  // A variant someone opened in the last 14 days keeps its tier: people paste the exact colour and size they want.
  const variant = variants.has(productId) && !(p?.viewed_days !== null && p?.viewed_days !== undefined && p.viewed_days <= 14);
  // Steady for STEADY.days (16 Nov 2026): a daily product nobody tracks is then checked every second day.
  const steady = isSteadyPrice(lows14.filter((r) => r.ago < STEADY.days).map((r) => r.p));
  // A confirmed Halyk Market or Technodom match stays daily (20 Nov 2026).
  const [m] = await sql<{ n: number }[]>`select count(*)::int as n from store_matches sm join marketplaces k on k.id = sm.marketplace_id
    where sm.product_id = ${productId} and sm.status = 'confirmed' and k.code in ('halyk', 'technodom')`;
  // Out of stock: the 50 000 ₸ rule still applies by its last observed price (audit 20 Nov 2026).
  const [last] = minPrice !== null ? [{ p: minPrice }] : await sql<{ p: number }[]>`select min_price as p from price_observations
    where product_id = ${productId} and min_price is not null order by observed_at desc limit 1`;
  // Quiet (29 Nov 2026): 1–2 sellers and nothing moving for two weeks; never for a product opened in the last days.
  const openedLately = p?.viewed_days != null && p.viewed_days <= VIEWED.dailyDays;
  const quiet = !openedLately && isQuietProduct(lows14.map((r) => ({ p: r.p, sellers: r.s, ago: r.ago })));
  const minutes = intervalFor(priority, { calm: isCalmPrice(lows14), inStock: minPrice !== null, variant, price: last?.p ?? null, steady, storeMatched: (m?.n ?? 0) > 0, quiet });
  await sql`update collection_schedule set priority = ${priority}, interval_minutes = ${minutes}, fail_count = 0,
    last_error = null, locked_until = null, next_check_at = now() + make_interval(mins => ${minutes})
    where product_id = ${productId}`;
}

/**
 * After every saved check: percentage targets set before the first price become prices (migration 0010), watchers
 * who set a price while the product was queued get its first price (with their price in tenge), then target
 * alerts are evaluated; messages go out at once to every channel the watcher connected (Telegram, a confirmed
 * email address), with no Kaspi request, so a visitor hears within minutes.
 */
async function afterSave(productId: number, externalId: string, price: number | null, seller: string | null, city: City = REFERENCE_CITY) {
  // Only the trackings judged by this city's prices: Almaty (city null) after a product check, another city after its
  // sellers request (migration 0028).
  const inCity = city === REFERENCE_CITY ? sql`coalesce(city, 'almaty') = 'almaty'` : sql`city = ${city}`;
  if (price !== null) {
    const pending = await sql<{ id: string; pct: number }[]>`
      select id, target_drop_pct as pct from trackings
      where product_id = ${productId} and target_price is null and target_drop_pct is not null and status <> 'removed' and ${inCity}`;
    for (const p of pending) {
      const target = targetForDrop(price, p.pct);
      if (target) await sql`update trackings set target_price = ${target} where id = ${p.id} and target_price is null`;
    }
  }
  if (price !== null) await queueFirstPrice(productId, price, city);
  if (price !== null) await evaluateTrackings(productId, externalId, price, seller, city);
  await sendAfterCheck();
}

/**
 * The first price goes out once there is a price and somewhere to send it: a watcher who connects Telegram or
 * confirms an email later gets it after the next check (or greetNewTrackings), and nobody is ever told "0 ₸". Marking
 * and queueing happen in one transaction, so a crash cannot mark a tracking as told without its message. Returns how
 * many trackings were told.
 */
async function queueFirstPrice(productId: number, price: number, city: City = REFERENCE_CITY): Promise<number> {
  return sql.begin(async (tx) => {
    const waiting = await tx<{ id: string; tg: boolean; mail: boolean; push: boolean }[]>`
      update trackings t set first_price_sent_at = now()
      from watchers w
      where t.product_id = ${productId} and t.watcher_id = w.id and t.status = 'active' and t.first_price_sent_at is null
        and ${city === REFERENCE_CITY ? tx`coalesce(t.city, 'almaty') = 'almaty'` : tx`t.city = ${city}`}
        and (w.telegram_chat_id is not null or w.email_confirmed_at is not null or exists (select 1 from push_subscriptions ps where ps.watcher_id = w.id))
      returning t.id, w.telegram_chat_id is not null as tg, w.email_confirmed_at is not null as mail, exists (select 1 from push_subscriptions ps where ps.watcher_id = w.id) as push`;
    for (const w of waiting) await queueNotification(tx, w, "first_price", price, `${w.id}:first`);
    // Its target already met: the first-price card says so («✅ Цена уже не выше вашей»), so no second alert for the
    // same check a minute later (audit 20 Nov 2026). The tracking counts as alerted; it re-arms as usual.
    if (waiting.length) await tx`update trackings set alert_state = 'triggered', last_triggered_at = now(), above_since = null
      where id = any(${tx.array(waiting.map((w) => w.id))}::uuid[]) and alert_state = 'armed' and target_price is not null and target_price >= ${price}`;
    return waiting.length;
  });
}

/**
 * The confirmation card right after a person starts tracking (the owner, 25 Nov 2026: a product tracked while it already
 * had a price got no message until its next check, the next morning, while one tracked before its first price got one
 * within minutes). Trackings not yet told, on an Almaty-priced product checked in the last GREET_FRESH_DAYS, get the
 * first-price card now with that observed price: price, their target, the gap. No Kaspi request; the website starts
 * manual.yml after a tracking, and its 30-minute schedule catches a person who connects Telegram or email later.
 * Older prices and other cities wait for the product's next check, as before.
 */
const GREET_FRESH_DAYS = 3;
async function greetNewTrackings(): Promise<number> {
  const rows = await sql<{ product_id: number; price: number }[]>`
    select distinct t.product_id, s.current_min_price as price
    from trackings t join product_state s on s.product_id = t.product_id
    where t.status = 'active' and t.first_price_sent_at is null and t.watcher_id is not null and coalesce(t.city, 'almaty') = 'almaty'
      and s.current_min_price is not null and s.last_checked_at > now() - make_interval(days => ${GREET_FRESH_DAYS})`;
  let told = 0;
  for (const r of rows) told += await queueFirstPrice(r.product_id, r.price);
  return told;
}

/**
 * One notification row per connected channel. Telegram keeps the plain idempotency key (rows from before email
 * existed use it); email adds ":email". The unique key makes a duplicate impossible, even with overlapping runs.
 */
async function queueNotification(sql: postgres.Sql | postgres.TransactionSql, t: { id: string; tg: boolean; mail: boolean; push?: boolean }, type: "first_price" | "target_reached" | "bought_ask" | "still_waiting", price: number, key: string) {
  // Browser notifications carry price alerts only; "Вы купили?" and «Всё ещё ждёте?» need answer buttons.
  const push = !!t.push && type !== "bought_ask" && type !== "still_waiting";
  if (t.tg || t.mail || push) newMessages = true;
  if (t.tg) await sql`insert into notifications (tracking_id, type, channel, price, idempotency_key)
    values (${t.id}, ${type}, 'telegram', ${price}, ${key}) on conflict (idempotency_key) do nothing`;
  if (t.mail) await sql`insert into notifications (tracking_id, type, channel, price, idempotency_key)
    values (${t.id}, ${type}, 'email', ${price}, ${`${key}:email`}) on conflict (idempotency_key) do nothing`;
  if (push) await sql`insert into notifications (tracking_id, type, channel, price, idempotency_key)
    values (${t.id}, ${type}, 'push', ${price}, ${`${key}:push`}) on conflict (idempotency_key) do nothing`;
}

async function evaluateTrackings(productId: number, externalId: string, price: number, seller: string | null, city: City = REFERENCE_CITY) {
  const rows = await sql<{ id: string; target_price: number; alert_state: "armed" | "triggered"; episode: number; last_triggered_at: Date | null; above_since: Date | null; tg: boolean; mail: boolean; push: boolean; legacy: boolean }[]>`
    select t.id, t.target_price, t.alert_state, t.episode, t.last_triggered_at, t.above_since, t.watcher_id is null as legacy,
           coalesce(w.telegram_chat_id is not null, false) as tg, coalesce(w.email_confirmed_at is not null, false) as mail,
           coalesce(exists (select 1 from push_subscriptions ps where ps.watcher_id = w.id), false) as push
    from trackings t left join watchers w on w.id = t.watcher_id
    where t.product_id = ${productId} and t.status = 'active' and t.target_price is not null
      and ${city === REFERENCE_CITY ? sql`coalesce(t.city, 'almaty') = 'almaty'` : sql`t.city = ${city}`}`;
  // One confirmation request per product and check, however many watchers crossed their price. A failed or refused
  // confirmation sends nothing (the next check tries again); a 403/429 stops the run like any other request.
  let confirmed: Promise<number | null> | undefined;
  const confirm = () => (confirmed ??= kaspi.fetchOffers(externalId, 50, CITIES[city]).then((o) => o[0]?.price ?? null, (e) => {
    if (e instanceof KaspiHttpError && e.isBlocking) breaker.blockedOnce();
    if (!(e instanceof KaspiRequestRefused)) console.error(`confirmation ${externalId}: ${e}`);
    return null;
  }));
  for (const r of rows) {
    // Nobody to tell (no Telegram, confirmed email or browser): leave the tracking as it is (audit 29 Nov 2026). Marking
    // it alerted with nothing sent meant a person who connects later never heard of a target already met; and the
    // confirmation request was spent for nobody. Once they connect, the next check alerts as usual.
    if (!r.legacy && !r.tg && !r.mail && !r.push) continue;
    const state: TrackingAlertState = {
      trackingId: r.id, targetPrice: r.target_price, state: r.alert_state, episode: r.episode,
      lastTriggeredAt: r.last_triggered_at, aboveSince: r.above_since,
    };
    const now = new Date();
    let d = evaluateAlert(state, price, now, false);
    if (d.action === "confirm") {
      // Re-fetch once before alerting so a glitch never reaches an inbox.
      const confirmedPrice = await confirm();
      d = confirmedPrice !== null && confirmedPrice <= r.target_price
        ? evaluateAlert(state, confirmedPrice, now, true)
        : { action: "none", next: state };
    }
    const n = d.next;
    // The new alert state and its messages are saved together: a crash in between can neither lose an alert
    // (state "triggered", nothing queued) nor queue one twice (the idempotency key).
    await sql.begin(async (tx) => {
      await tx`update trackings set alert_state = ${n.state}, episode = ${n.episode},
        last_triggered_at = ${n.lastTriggeredAt}, above_since = ${n.aboveSince} where id = ${r.id}`;
      // A watcher with no channel has nowhere to be told; the page and "Мои товары" still show the price.
      if (d.action === "send") await queueNotification(tx, r, "target_reached", price, d.idempotencyKey);
    });
    void seller;
  }
}

/** Queued Telegram messages for watchers (first price, target reached). Only the Telegram API is called. */
/**
 * A link into BAĞA that also signs the reader in, in whatever browser opens it (Telegram's own included; DECISIONS.md
 * 2026-11-16 "Sign-in links in alerts", migration 0032): /api/my/enter with the person's code, then the page.
 */
async function enterUrl(watcherId: string, locale: "ru" | "kk", to: string): Promise<string> {
  const code = await accessCodeFor(sql, watcherId, randomBytes(18).toString("base64url"));
  return `${env.siteUrl()}/api/my/enter?c=${code}&l=${locale}&to=${encodeURIComponent(to)}`;
}

/**
 * A queued «ваша цена есть на …» message (migration 0040), read again when it is sent: nothing goes out when the store's
 * latest price is above the target or out of stock, or when Kaspi reached the target meanwhile (its own alert says so).
 */
async function storeMessage(q: { match_id: number | null; watcher_id: string; locale: "ru" | "kk"; title: string; target_price: number | null }, path: string): Promise<StoreTargetMessage> {
  const info = q.match_id ? await storeTargetInfo(sql, q.match_id) : null;
  const target = q.target_price;
  if (!info || target === null || !info.inStock || info.price > target || info.kaspi === null || info.kaspi <= target) {
    throw new DeliveryError("store target no longer met", true);
  }
  return { locale: q.locale, title: q.title, storeName: info.storeName, storePrice: info.price, observedAt: info.observedAt, target,
    kaspi: info.kaspi, storeUrl: info.url, productUrl: await enterUrl(q.watcher_id, q.locale, path) };
}

async function sendTelegramQueued() {
  const token = env.telegramBotToken();
  if (!token) return;
  const queued = await sql<{ id: number; type: "first_price" | "target_reached" | "bought_ask" | "store_target" | "still_waiting"; match_id: number | null; price: number; created_at: Date; target_price: number | null; chat_id: string; locale: "ru" | "kk"; title: string; external_id: string; current: number | null; offer_count: number; bought_code: string | null; image: string | null; low30: number | null; seller: string | null; watcher_id: string }[]>`
    select n.id, n.type, n.match_id::int as match_id, n.price, n.created_at, t.target_price, w.id as watcher_id, w.telegram_chat_id::text as chat_id, w.locale, p.title, p.external_id,
           -- A tracking in another city (migration 0028) gets that city's price, the one stored with its message, and none of
           -- Almaty's extras (seller count, 30-day low, cheapest seller; audit 20 Nov 2026).
           case when coalesce(t.city, 'almaty') <> 'almaty' then n.price else s.current_min_price end as current,
           case when coalesce(t.city, 'almaty') <> 'almaty' then 0 else coalesce(s.offer_count, 0) end as offer_count, t.bought_code,
           p.image_url as image, case when coalesce(t.city, 'almaty') <> 'almaty' then null else (select min(o.min_price)::int from price_observations o where o.product_id = p.id and o.min_price is not null
             and o.observed_at > now() - interval '30 days') end as low30,
           case when coalesce(t.city, 'almaty') <> 'almaty' then null else (select se.name from offers_current oc join sellers se on se.id = oc.seller_id where oc.product_id = p.id order by oc.price limit 1) end as seller
    from notifications n
    join trackings t on t.id = n.tracking_id
    join watchers w on w.id = t.watcher_id
    join products p on p.id = t.product_id
    left join product_state s on s.product_id = p.id
    where n.id = any(${sql.array(await claimNotifications(sql, "telegram"))}::bigint[])`;
  for (const q of queued) {
    const site = env.siteUrl();
    if (q.type === "store_target") {
      try {
        const m = await storeMessage(q, `/${q.locale}/p/${q.external_id}?utm_source=tg_store`);
        await startSend(sql, q.id);
        await markSent(sql, q.id, String(await sendTelegram(token, q.chat_id, renderStoreTargetTelegram(m))));
      } catch (e) { await telegramFailed(q.id, q.chat_id, e); }
      continue;
    }
    if (q.type === "still_waiting") {
      try {
        const msg = renderTelegramWaitingAsk({ locale: q.locale, title: q.title, code: q.bought_code ?? "", target: q.target_price, current: q.current, low30: q.low30,
          productUrl: await enterUrl(q.watcher_id, q.locale, `/${q.locale}/p/${q.external_id}?utm_source=tg_waiting`) });
        await startSend(sql, q.id);
        await markSent(sql, q.id, String(await sendTelegram(token, q.chat_id, msg)));
      } catch (e) { await telegramFailed(q.id, q.chat_id, e); }
      continue;
    }
    const msg = q.type === "bought_ask" ? renderTelegramBoughtAsk({ locale: q.locale, title: q.title, code: q.bought_code ?? "" }) : renderTelegramAlert({
      type: q.type, locale: q.locale, title: q.title,
      price: q.type === "first_price" ? q.current : q.price, target: q.target_price, offerCount: q.offer_count,
      productUrl: await enterUrl(q.watcher_id, q.locale, `/${q.locale}/p/${q.external_id}?utm_source=tg_alert`), kaspiUrl: `${site}/go/${q.external_id}?n=${q.id}`,
      myUrl: await enterUrl(q.watcher_id, q.locale, `/${q.locale}/my?utm_source=tg_alert`), low30: q.low30, seller: q.seller, imageUrl: q.image,
      checkedAt: q.created_at, // queued right after the check that saw this price
    });
    try {
      await startSend(sql, q.id);
      // Alerts go as a product card (the photo with the message); "Вы купили?" as text.
      const messageId = "photo" in msg ? await sendTelegramCard(token, q.chat_id, msg as { html: string; buttons: TelegramButton[]; photo: string | null }) : await sendTelegram(token, q.chat_id, msg);
      await markSent(sql, q.id, String(messageId));
    } catch (e) {
      await telegramFailed(q.id, q.chat_id, e);
    }
  }
}

/** A failed Telegram send; a chat that blocked the bot is unlinked (chatGone). */
async function telegramFailed(id: number, chatId: string, e: unknown) {
  await deliveryFailed(id, e);
  if (chatGone(e)) await sql`update watchers set telegram_chat_id = null where telegram_chat_id = ${chatId}`.catch((x) => console.error(`unlink ${x}`));
}

/** A failed send, recorded with its retry (markFailed in packages/db/src/delivery.ts). */
async function deliveryFailed(id: number, e: unknown) {
  const next = await markFailed(sql, id, e instanceof DeliveryError && e.permanent, String(e));
  console.error(`notification ${id}: ${e} → ${next.status === "queued" ? `retry in ${next.retryInMinutes} min` : "failed"}`);
}

/**
 * Sending. The full round (crash recovery and expiry, "Вы купили?" asks, retries due) runs at the start and end of a
 * run and at most every FULL_SEND_EVERY_MS in between; after a check, messages go out at once only when that check
 * queued one (newMessages). Running the full round after every check cost ~2 s a check on 6 Nov (database round
 * trips from the runner), which the Kaspi pacing then had to wait for: 17% fewer checks.
 */
const FULL_SEND_EVERY_MS = 5 * 60_000;
let lastFullSend = 0;
let newMessages = false;
async function sendQueued(full = true) {
  if (full) {
    await tidyDeliveries(sql);
    await queueBoughtAsks();
    await queueWaitingAsks();
    lastFullSend = Date.now();
  }
  newMessages = false;
  await sendTelegramQueued();
  await sendEmailQueued();
  await sendPushQueued();
  // «Поймали снижение» never shrinks: what the alerts caught goes into the ledger (migration 0042).
  if (full) await recordCaughtDrops(sql).catch((e) => console.error(`caught drops: ${e}`));
  // And the store finds told («ваша цена есть на …», migration 0048); fails quietly until the migration is applied.
  if (full) await recordStoreCaught(sql).catch((e) => { if ((e as { code?: string }).code !== "42P01") console.error(`store caught: ${e}`); });
}
async function sendAfterCheck() {
  if (Date.now() - lastFullSend >= FULL_SEND_EVERY_MS) await sendQueued(true);
  else if (newMessages) await sendQueued(false);
}

/**
 * The daily drops post in the public channel, after a finished collection run. Once a day: skipped when another
 * run already finished checks today (a backup trigger after a crash). Database and Telegram only, no Kaspi.
 */
async function postToChannel(runId: number) {
  const token = env.telegramBotToken();
  const channel = env.telegramChannel();
  if (!token || !channel) return;
  const [earlier] = await sql<{ n: number }[]>`
    select count(*)::int as n from collection_runs where id <> ${runId} and checked > 0 and finished_at is not null
      -- A stopped run posts nothing, so it does not count (18 Dec 2026: a run stopped after 10 failed checks at 09:01
      -- Almaty and the full run after it skipped the day's post).
      and aborted_reason is null
      and (finished_at at time zone 'Asia/Almaty')::date = (now() at time zone 'Asia/Almaty')::date`;
  if (earlier!.n > 0) return;
  const day = almatyDay(), locale = env.telegramChannelLocale(), site = env.siteUrl(), saleId = runningSale(day)?.id ?? null;
  // Monday: the week in review (the owner, 9 Dec 2026).
  if (isWeeklyDay(day)) {
    const { pct, up } = await weeklyChannelData(sql);
    const msg = renderWeeklyPost({ locale, pct, up, site, day });
    if (msg) {
      await sendChannelPost(token, channel, msg);
      console.log(`channel post: weekly, ${pct.length} drops, ${up.length} rises`);
      return;
    }
    console.log("channel post: nothing moved this week, today's drops instead");
  }
  // Thursday: what is cheaper at other stores than on Kaspi (the owner, 9 Dec 2026); today's drops when there is none.
  if (isStoresDay(day)) {
    const rows = await storesChannelData(sql).catch(() => []);
    const msg = renderStoresPost({ locale, rows, site, day });
    if (msg) {
      await sendChannelPost(token, channel, msg);
      console.log(`channel post: stores, ${rows.length} products`);
      return;
    }
  }
  // Tuesday–Sunday: today's drops; on a day with none of CHANNEL.minPct, the week list.
  const today = await dayMoves(sql);
  // Also a drop against a week ago (rule W): a one-day spike that came back is not a drop (9 Dec: Galaxy A55 «−30%»).
  const weekDown = await weekMovers(sql, "down", 500, CHANNEL.minPct);
  const weekIds = new Set(weekDown.map((m) => m.externalId));
  const drops = today.day === day ? today.down.filter((m) => stillMoving(m) && m.pct <= -CHANNEL.minPct && m.now >= CHEAP.price && weekIds.has(m.externalId)) : [];
  if (drops.length) {
    await sendChannelPost(token, channel, renderDailyPost({ locale, drops: pickForChannel(drops, CHANNEL.daily), site, day, saleId }));
    console.log(`channel post: daily, ${drops.length} drops today`);
    return;
  }
  const movers = pickForChannel(weekDown, CHANNEL.daily);
  if (!movers.length) { console.log("channel post: no drops of 5% or more"); return; }
  await sendChannelPost(token, channel, renderChannelPost({ locale, movers, site, day, saleId }));
  console.log(`channel post: ${movers.length} drops this week`);
}

/**
 * "Вы купили?" (migration 0011): asked once per tracking, 20 hours to 7 days after its target alert went out, unless
 * the visitor already answered in "Мои товары". The ask gets the code its answer links carry. Also drops funnel
 * events older than 180 days, as the privacy page says. Database only, no Kaspi request.
 */
async function queueBoughtAsks() {
  await sql.begin(async (tx) => {
    const due = await tx<{ id: string; tg: boolean; mail: boolean }[]>`
      update trackings t set bought_asked_at = now(), bought_code = coalesce(t.bought_code, replace(gen_random_uuid()::text, '-', ''))
      from watchers w
      where w.id = t.watcher_id and t.bought is null and t.bought_asked_at is null and t.product_id is not null
        and exists (select 1 from notifications n where n.tracking_id = t.id and n.type = 'target_reached' and n.status = 'sent'
                    and n.sent_at between now() - interval '7 days' and now() - interval '20 hours')
      returning t.id, w.telegram_chat_id is not null as tg, w.email_confirmed_at is not null as mail`;
    for (const t of due) await queueNotification(tx, t, "bought_ask", 0, `${t.id}:bought`);
    // «Пока нет»: asked once more WAITING.secondBoughtAskDays later (the owner, 3 Dec 2026), never a third time.
    const again = await tx<{ id: string; tg: boolean; mail: boolean }[]>`
      select t.id, w.telegram_chat_id is not null as tg, w.email_confirmed_at is not null as mail
      from trackings t join watchers w on w.id = t.watcher_id
      where t.bought = 'later' and t.status = 'active' and t.bought_code is not null and t.product_id is not null
        and t.bought_at < now() - make_interval(days => ${WAITING.secondBoughtAskDays})
        and (w.telegram_chat_id is not null or w.email_confirmed_at is not null)
        and not exists (select 1 from notifications n where n.tracking_id = t.id and n.idempotency_key in (t.id || ':bought2', t.id || ':bought2:email'))`;
    for (const t of again) await queueNotification(tx, t, "bought_ask", 0, `${t.id}:bought2`);
  });
}

/**
 * «Всё ещё ждёте?» (packages/core/src/waiting.ts): once per WAITING.askAgainDays, to a person with Telegram or a
 * confirmed email whose tracking has been quiet WAITING.quietDays and whose target is still below Kaspi's price. Sent
 * in the day only (as the 3-day note). The buttons answer with the tracking's answer code (bought_code).
 */
async function queueWaitingAsks() {
  if (!quietReady || !digestSendHour(new Date())) return;
  const day = new Date().toISOString().slice(0, 10);
  await sql.begin(async (tx) => {
    const due = await takeWaitingAsks(tx);
    for (const t of due) await queueNotification(tx, t, "still_waiting", 0, `${t.id}:waiting:${day}`);
    if (due.length) console.log(`still waiting? asked ${due.length}`);
  });
}

/** Once a run: funnel events older than 180 days (as the privacy page says) and email limit rows older than 2 days. */
async function cleanUp() {
  await sql`delete from events where at < now() - interval '180 days'`;
  await sql`delete from email_requests where at < now() - interval '2 days'`;
  // Sign-in keys made by mail scanners and never used again (migration 0032).
  const keys = await dropUnusedKeys(sql).catch(() => 0);
  if (keys) console.log(`cleanUp: ${keys} unused sign-in key(s) removed`);
}

/**
 * Queued emails for watchers with a confirmed address (migration 0008). Only the Resend API is called, at most two
 * requests a second (Resend's limit). Every email carries the one-click unsubscribe header.
 */
async function sendEmailQueued() {
  const key = env.resendApiKey();
  if (!key) return;
  const queued = await sql<{ id: number; key: string; type: "first_price" | "target_reached" | "bought_ask" | "store_target" | "still_waiting"; match_id: number | null; price: number; created_at: Date; target_price: number | null; email: string; stop_code: string; locale: "ru" | "kk"; title: string; external_id: string; current: number | null; offer_count: number; bought_code: string | null; image: string | null; low30: number | null; seller: string | null; watcher_id: string }[]>`
    select n.id, n.idempotency_key as key, n.type, n.match_id::int as match_id, n.price, n.created_at, t.target_price, w.id as watcher_id, w.email, w.email_stop_code as stop_code, w.locale, p.title, p.external_id,
           -- A tracking in another city (migration 0028) gets that city's price, the one stored with its message, and none of
           -- Almaty's extras (seller count, 30-day low, cheapest seller; audit 20 Nov 2026).
           case when coalesce(t.city, 'almaty') <> 'almaty' then n.price else s.current_min_price end as current,
           case when coalesce(t.city, 'almaty') <> 'almaty' then 0 else coalesce(s.offer_count, 0) end as offer_count, t.bought_code,
           p.image_url as image, case when coalesce(t.city, 'almaty') <> 'almaty' then null else (select min(o.min_price)::int from price_observations o where o.product_id = p.id and o.min_price is not null
             and o.observed_at > now() - interval '30 days') end as low30,
           case when coalesce(t.city, 'almaty') <> 'almaty' then null else (select se.name from offers_current oc join sellers se on se.id = oc.seller_id where oc.product_id = p.id order by oc.price limit 1) end as seller
    from notifications n
    join trackings t on t.id = n.tracking_id
    join watchers w on w.id = t.watcher_id
    join products p on p.id = t.product_id
    left join product_state s on s.product_id = p.id
    where n.id = any(${sql.array(await claimNotifications(sql, "email"))}::bigint[])`;
  for (const q of queued) {
    const site = env.siteUrl();
    if (q.type === "store_target") {
      try {
        const m = await storeMessage(q, `/${q.locale}/p/${q.external_id}?utm_source=email_store`);
        await startSend(sql, q.id);
        const r = await sendViaResend(key, env.emailFrom(), q.email, renderStoreTargetEmail({ ...m, stopUrl: `${site}/${q.locale}/email?stop=${q.stop_code}` }),
          `${site}/api/email/stop?c=${q.stop_code}`, q.key);
        await markSent(sql, q.id, r.id);
      } catch (e) { await deliveryFailed(q.id, e); }
      await new Promise((r) => setTimeout(r, 600));
      continue;
    }
    const stopUrl = `${site}/${q.locale}/email?stop=${q.stop_code}`;
    const msg = q.type === "still_waiting" ? renderWaitingEmail({
      locale: q.locale, title: q.title, target: q.target_price, current: q.current, low30: q.low30, stopUrl,
      productUrl: await enterUrl(q.watcher_id, q.locale, `/${q.locale}/p/${q.external_id}?utm_source=email_waiting`),
      myUrl: await enterUrl(q.watcher_id, q.locale, `/${q.locale}/my?utm_source=email_waiting`),
    }) : q.type === "bought_ask" ? renderBoughtEmail({
      locale: q.locale, title: q.title, stopUrl,
      answerUrl: (a) => `${site}/${q.locale}/bought/${q.bought_code}?a=${a}`,
    }) : renderAlertEmail({
      type: q.type, locale: q.locale, title: q.title,
      price: q.type === "first_price" ? q.current : q.price, target: q.target_price,
      seller: q.type === "target_reached" ? q.seller : null, offerCount: q.offer_count, // the query leaves it out for another city
      productUrl: await enterUrl(q.watcher_id, q.locale, `/${q.locale}/p/${q.external_id}?utm_source=email_alert`), kaspiUrl: `${site}/go/${q.external_id}?n=${q.id}`,
      stopUrl, myUrl: await enterUrl(q.watcher_id, q.locale, `/${q.locale}/my?utm_source=email_alert`), low30: q.low30, imageUrl: q.image,
      checkedAt: q.created_at,
    });
    try {
      await startSend(sql, q.id);
      const r = await sendViaResend(key, env.emailFrom(), q.email, msg, `${site}/api/email/stop?c=${q.stop_code}`, q.key);
      await markSent(sql, q.id, r.id);
    } catch (e) {
      await deliveryFailed(q.id, e);
    }
    await new Promise((r) => setTimeout(r, 600));
  }
}

/**
 * Queued browser notifications (migration 0038): one message to every browser the watcher allowed. A browser the push
 * service no longer knows (404/410) loses its row; the message counts as sent when at least one browser took it.
 */
async function sendPushQueued() {
  const key = env.vapidPrivateKey();
  if (!key) return;
  const queued = await sql<{ id: number; type: "first_price" | "target_reached" | "bought_ask" | "store_target" | "still_waiting"; match_id: number | null; price: number; target_price: number | null; watcher_id: string; locale: "ru" | "kk"; title: string; external_id: string; current: number | null; push_done: string[] }[]>`
    select n.id, n.type, n.match_id::int as match_id, n.price, t.target_price, w.id as watcher_id, w.locale, p.title, p.external_id, case when coalesce(t.city, 'almaty') <> 'almaty' then n.price else s.current_min_price end as current,
           n.push_done::text[] as push_done
    from notifications n
    join trackings t on t.id = n.tracking_id
    join watchers w on w.id = t.watcher_id
    join products p on p.id = t.product_id
    left join product_state s on s.product_id = p.id
    where n.id = any(${sql.array(await claimNotifications(sql, "push"))}::bigint[])`;
  for (const q of queued) {
    try {
      await startSend(sql, q.id);
      if (q.type === "bought_ask" || q.type === "still_waiting") throw new DeliveryError("no question by push", true);
      const path = `/${q.locale}/p/${q.external_id}?utm_source=push_store`;
      const msg = q.type === "store_target" ? renderStoreTargetPush({ ...(await storeMessage(q, path)), externalId: q.external_id, url: path }) : renderPushAlert({
        type: q.type, locale: q.locale, title: q.title, externalId: q.external_id,
        price: q.type === "first_price" ? q.current : q.price, target: q.target_price,
        url: `/${q.locale}/p/${q.external_id}?utm_source=push_alert`, // a path: the site that subscribed opens it
      });
      // Per browser (migration 0044): a browser that took it is recorded at once, so a retry (one browser failed for a
      // while) or a re-send after a crash goes only to the browsers that have not had it.
      const done = new Set(q.push_done.map(Number));
      let delivered = done.size, gone = 0, lastError: unknown = null;
      const subs = await pushSubscriptionsOf(sql, q.watcher_id);
      for (const sub of subs) {
        if (done.has(sub.id)) continue;
        try {
          if ((await sendPush(sub, msg, key, env.siteUrl())) === "ok") {
            delivered++;
            await sql`update notifications set push_done = array_append(push_done, ${sub.id}::bigint) where id = ${q.id}`;
            await pushWorked(sql, sub.id);
          } else { gone++; await dropPushSubscription(sql, sub.id); }
        } catch (e) { lastError = e; }
      }
      // A browser that failed for a while is tried again (its retry skips the ones that have it); the others are done.
      if (lastError) throw new DeliveryError(String(lastError), false);
      if (delivered) await markSent(sql, q.id, `push:${delivered}`);
      else throw new DeliveryError(`no browser took it (${gone} gone)`, true);
    } catch (e) {
      await deliveryFailed(q.id, e);
    }
  }
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => sql.end());

export { canonicalProductUrl };
