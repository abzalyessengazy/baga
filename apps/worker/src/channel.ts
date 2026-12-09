import { formatTenge, isGiftListing, shortTitle } from "@baga/core";
import type { Mover } from "@baga/db";
import type { TelegramButton } from "./telegram";

/**
 * The daily post in BAĞA's public Telegram channel (DECISIONS.md, 2026-11-03 "Sale check, week movers, channel"):
 * the week's biggest drops by our own checks, sent once at the end of the day's collection run. Links carry
 * utm_source=tg_channel so the funnel shows what the channel brings.
 */
type Locale = "ru" | "kk";
const copy = {
  ru: {
    title: "Подешевели за неделю",
    sale: (name: string) => `Идёт ${name}: это цены во время акции.`,
    note: "Только цены, которые мы сами видели на Kaspi.kz. Перед покупкой проверьте цену на Kaspi.",
    all: "Все изменения цен",
    sales: { kaspiJuma202611: "Kaspi Жұма", singlesDay2026: "распродажа 11.11" } as Record<string, string>,
  },
  kk: {
    title: "Бір аптада арзандағандар",
    sale: (name: string) => `${name} жүріп жатыр: бұл акция кезіндегі бағалар.`,
    note: "Тек Kaspi.kz-те өзіміз көрген бағалар. Сатып алар алдында Kaspi-дегі бағаны тексеріңіз.",
    all: "Барлық баға өзгерістері",
    sales: { kaspiJuma202611: "Kaspi Жұма", singlesDay2026: "11.11 жәрмеңкесі" } as Record<string, string>,
  },
} as const;

const esc = (s: string) => s.replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[ch]!);

type Post = { html: string; buttons: TelegramButton[]; previewUrl: string | null; previewLarge: true };
/** The first product's page: Telegram shows its link card (price, verdict, price history; opengraph-image.tsx) above the post. */
const preview = (ms: { externalId: string }[], locale: Locale, site: string) => (ms[0] ? `${site}/${locale}/p/${ms[0].externalId}?utm_source=tg_channel` : null);

export function renderChannelPost(p: { locale: Locale; movers: Mover[]; site: string; day: string; saleId: string | null }): Post {
  const c = copy[p.locale];
  const f = (n: number) => formatTenge(n, p.locale);
  const link = (path: string) => `${p.site}/${p.locale}${path}?utm_source=tg_channel`;
  const [, mm, dd] = p.day.split("-");
  const saleName = p.saleId ? c.sales[p.saleId] : undefined;
  const html = [
    `📉 <b>${c.title}</b> · ${dd}.${mm}`,
    ...(saleName ? [`🛍 ${esc(c.sale(saleName))}`] : []),
    "",
    ...p.movers.flatMap((m, i) => [
      `${i + 1}. <a href="${link(`/p/${m.externalId}`)}">${esc(shortTitle((p.locale === "kk" && m.titleKk) || m.title))}</a>`,
      `<s>${f(m.was)}</s> → <b>${f(m.now)}</b> · −${Math.abs(m.pct)}%`,
      "",
    ]),
    `<i>${c.note}</i>`,
  ].join("\n");
  return { html, buttons: [{ text: c.all, url: link("/drops") }], previewUrl: preview(p.movers, p.locale, p.site), previewLarge: true };
}

/**
 * Daily and weekly posts (the owner, 9 Dec 2026: «set up daily and weekly posts to automatically publish»). Tuesday
 * to Sunday: today's drops by our own checks (rule D: today's lowest price against yesterday's), with how many
 * products were checked; on a day with no drop of CHANNEL.minPct, the week list above instead. Monday: the week in
 * review — biggest drops in percent, biggest in tenge, and what went up. Observed prices only; never a forecast.
 */
export const CHANNEL = { minPct: 5, daily: 5, weekly: 5, weeklyTenge: 3, weeklyUp: 3 } as const;

const copy2 = {
  ru: {
    today: "Подешевели сегодня",
    checked: (n: string, d: number) => `Проверили сегодня на Kaspi: ${n}. Подешевели на ${CHANNEL.minPct}% и больше: ${d}.`,
    week: "Итоги недели",
    weekPct: "Подешевели сильнее всего",
    weekTenge: "Самая большая разница в тенге",
    weekUp: "Подорожали за неделю",
    track: "Следить за своей ценой",
    ask: "💬 Что выбираете сейчас? Пишите в комментариях.",
  },
  kk: {
    today: "Бүгін арзандағандар",
    checked: (n: string, d: number) => `Бүгін Kaspi-де тексерілді: ${n}. ${CHANNEL.minPct}% және одан көп арзандады: ${d}.`,
    week: "Апта қорытындысы",
    weekPct: "Ең көп арзандағандар",
    weekTenge: "Теңгемен ең үлкен айырма",
    weekUp: "Апта ішінде қымбаттағандар",
    track: "Өз бағаңызды бақылау",
    ask: "💬 Қазір не таңдап жүрсіз? Пікірлерде жазыңыз.",
  },
} as const;

type Line = Pick<Mover, "externalId" | "title" | "titleKk" | "was" | "now" | "pct">;

function lines(ms: Line[], locale: Locale, site: string, tenge = false): string[] {
  const f = (n: number) => formatTenge(n, locale);
  const link = (path: string) => `${site}/${locale}${path}?utm_source=tg_channel`;
  return ms.flatMap((m, i) => [
    `${i + 1}. <a href="${link(`/p/${m.externalId}`)}">${esc(shortTitle((locale === "kk" && m.titleKk) || m.title))}</a>`,
    `<s>${f(m.was)}</s> → <b>${f(m.now)}</b> · ${tenge ? `${m.now < m.was ? "−" : "+"}${f(Math.abs(m.now - m.was))}` : `${m.pct < 0 ? "−" : "+"}${Math.abs(m.pct)}%`}`,
    "",
  ]);
}

const ddmm = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}`;

/** Tuesday–Sunday: today's drops, biggest percent first. */
export function renderDailyPost(p: { locale: Locale; drops: Line[]; checked: number; dropCount: number; site: string; day: string; saleId: string | null }): Post {
  const c = copy[p.locale], c2 = copy2[p.locale];
  const link = (path: string) => `${p.site}/${p.locale}${path}?utm_source=tg_channel`;
  const saleName = p.saleId ? c.sales[p.saleId] : undefined;
  const html = [
    `📉 <b>${c2.today}</b> · ${ddmm(p.day)}`,
    ...(saleName ? [`🛍 ${esc(c.sale(saleName))}`] : []),
    esc(c2.checked(new Intl.NumberFormat("ru-RU").format(p.checked), p.dropCount)),
    "",
    ...lines(p.drops, p.locale, p.site),
    `<i>${c.note}</i>`,
  ].join("\n");
  return { html, buttons: [{ text: c.all, url: link("/drops") }, { text: c2.track, url: link("") }], previewUrl: preview(p.drops, p.locale, p.site), previewLarge: true };
}

/** Monday: the week in review. Empty sections are left out; null when there is nothing at all. */
export function renderWeeklyPost(p: { locale: Locale; pct: Line[]; tenge: Line[]; up: Line[]; site: string; day: string }): Post | null {
  if (!p.pct.length && !p.tenge.length && !p.up.length) return null;
  const c = copy[p.locale], c2 = copy2[p.locale];
  const link = (path: string) => `${p.site}/${p.locale}${path}?utm_source=tg_channel`;
  const section = (title: string, ms: Line[], tenge = false) => (ms.length ? [`<b>${title}</b>`, "", ...lines(ms, p.locale, p.site, tenge)] : []);
  const html = [
    `🧾 <b>${c2.week}</b> · ${ddmm(p.day)}`,
    "",
    ...section(`📉 ${c2.weekPct}`, p.pct),
    ...section(`💰 ${c2.weekTenge}`, p.tenge, true),
    ...section(`📈 ${c2.weekUp}`, p.up),
    `<i>${c.note}</i>`,
    "",
    c2.ask,
  ].join("\n");
  return { html, buttons: [{ text: c.all, url: link("/drops") }, { text: c2.track, url: link("") }], previewUrl: preview([...p.pct, ...p.tenge, ...p.up], p.locale, p.site), previewLarge: true };
}

/**
 * What goes into a post: no «+ подарок» bundles (a gift listing's price is not the product's, 6 Dec 2026), and one
 * colour of a model when its colours moved the same way (9 Dec: two Galaxy A07S colours, same prices, one under the
 * other).
 */
export function pickForChannel<T extends Line>(ms: T[], n: number, skip: Set<string> = new Set()): T[] {
  const out: T[] = [], seen = new Set<string>();
  for (const m of ms) {
    if (out.length >= n) break;
    if (skip.has(m.externalId) || isGiftListing(m.title)) continue;
    const key = `${m.was}|${m.now}|${m.title.toLowerCase().split(/\s+/).slice(0, 4).join(" ")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(m);
  }
  return out;
}

/** Monday in Almaty: the weekly post's day. */
export const isWeeklyDay = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay() === 1;
