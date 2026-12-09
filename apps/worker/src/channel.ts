import { formatTenge, isGiftListing, shortTitle } from "@baga/core";
import type { Mover } from "@baga/db";
import { sendTelegram, sendTelegramAlbum, DeliveryError, type TelegramButton } from "./telegram";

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
    note: "Цены Kaspi.kz по нашим проверкам",
    all: "Все изменения цен",
    sales: { kaspiJuma202611: "Kaspi Жұма", singlesDay2026: "распродажа 11.11" } as Record<string, string>,
  },
  kk: {
    title: "Бір аптада арзандағандар",
    sale: (name: string) => `${name} жүріп жатыр: бұл акция кезіндегі бағалар.`,
    note: "Kaspi.kz бағалары, өз тексеруіміз бойынша",
    all: "Барлық баға өзгерістері",
    sales: { kaspiJuma202611: "Kaspi Жұма", singlesDay2026: "11.11 жәрмеңкесі" } as Record<string, string>,
  },
} as const;

const esc = (s: string) => s.replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[ch]!);

/**
 * A channel post: the text with its buttons, and — when every product has a photo — the same list as the caption of an
 * album of their photos, numbered to match (the owner, 9 Dec 2026: «add icons of products»), the buttons' links at the
 * caption's end (an album carries no buttons).
 */
export type Post = { html: string; buttons: TelegramButton[]; photos: string[]; caption: string | null };

/**
 * Daily and weekly posts (the owner, 9 Dec 2026: «set up daily and weekly posts to automatically publish»; short, with
 * icons, no counts, no link preview). Tuesday to Sunday: today's drops by our own checks that are also drops against
 * a week ago (a one-day spike that came back is not a drop); on a day with none, the week's drops. Monday: the week in
 * review. One line per product: the change, the name, today's lowest price. Observed prices only; never a forecast.
 */
export const CHANNEL = { minPct: 5, daily: 5, weekly: 3, weeklyTenge: 2, weeklyUp: 2 } as const;

const copy2 = {
  ru: {
    today: "Подешевели сегодня",
    week: "Итоги недели",
    weekPct: "Подешевели сильнее всего",
    weekTenge: "Больше всего в тенге",
    weekUp: "Подорожали",
    track: "Следить за своей ценой",
    ask: "💬 Что выбираете? Пишите в комментариях",
    mainDay: (name: string, diff: string) => `💡 Главное: ${name} — на ${diff} дешевле, чем вчера`,
    mainWeekTenge: (name: string, diff: string) => `💡 Главное: ${name} — на ${diff} дешевле, чем неделю назад`,
    mainHalf: (name: string, now: string) => `💡 Главное: ${name} — вдвое дешевле, чем неделю назад: ${now}`,
    mainPct: (name: string, pct: number) => `💡 Главное: ${name} — на ${pct}% дешевле, чем неделю назад`,
  },
  kk: {
    today: "Бүгін арзандағандар",
    week: "Апта қорытындысы",
    weekPct: "Ең көп арзандағандар",
    weekTenge: "Теңгемен ең көп",
    weekUp: "Қымбаттағандар",
    track: "Өз бағаңызды бақылау",
    ask: "💬 Не таңдап жүрсіз? Пікірлерде жазыңыз",
    mainDay: (name: string, diff: string) => `💡 Басты жаңалық: ${name} — кешегіден ${diff} арзан`,
    mainWeekTenge: (name: string, diff: string) => `💡 Басты жаңалық: ${name} — бір апта бұрынғыдан ${diff} арзан`,
    mainHalf: (name: string, now: string) => `💡 Басты жаңалық: ${name} — бір апта бұрынғыдан екі есе арзан: ${now}`,
    mainPct: (name: string, pct: number) => `💡 Басты жаңалық: ${name} — бір апта бұрынғыдан ${pct}% арзан`,
  },
} as const;

type Line = Pick<Mover, "externalId" | "title" | "titleKk" | "imageUrl" | "was" | "now" | "pct">;
const NUM = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣", "🔟"];

/** A name that fits a line: before the spec list (« / Intel Core…»), at most 42 characters. */
export function channelName(title: string): string {
  const t = shortTitle(title).split(" / ")[0]!.trim();
  return t.length > 42 ? `${t.slice(0, 41).trimEnd()}…` : t;
}

/** Two lines a product: its number and linked name; the old price struck out, today's, and the change. */
function lines(ms: Line[], locale: Locale, site: string, from = 0, tenge = false): string[] {
  const f = (n: number) => formatTenge(n, locale);
  const link = (id: string) => `${site}/${locale}/p/${id}?utm_source=tg_channel`;
  return ms.flatMap((m, i) => {
    const down = m.now < m.was;
    const change = tenge ? f(Math.abs(m.now - m.was)) : `${Math.abs(m.pct)}%`;
    return [
      ...(i ? [""] : []),
      `${NUM[from + i] ?? `${from + i + 1}.`} <a href="${link(m.externalId)}">${esc(channelName((locale === "kk" && m.titleKk) || m.title))}</a>`,
      `<s>${f(m.was)}</s> → <b>${f(m.now)}</b> · ${down ? "🔻" : "🔺"}${change}`,
    ];
  });
}

/**
 * «💡 Главное»: one line on top, built from the numbers (the owner, 9 Dec 2026), never free text: the biggest saving
 * in tenge among the listed drops (daily), or the week's biggest drop in percent («вдвое» from 50%).
 */
const nameOf = (m: Line, locale: Locale) => channelName((locale === "kk" && m.titleKk) || m.title);
function mainBySaving(ms: Line[], locale: Locale, week: boolean): string | null {
  const best = ms.filter((m) => m.now < m.was).sort((a, b) => (b.was - b.now) - (a.was - a.now))[0];
  if (!best) return null;
  const c2 = copy2[locale], diff = formatTenge(best.was - best.now, locale);
  return week ? c2.mainWeekTenge(nameOf(best, locale), diff) : c2.mainDay(nameOf(best, locale), diff);
}

const ddmm = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}`;

function post(p: { locale: Locale; site: string; header: string; main: string | null; saleId: string | null; body: string[]; items: Line[]; ask?: boolean }): Post {
  const c = copy[p.locale], c2 = copy2[p.locale];
  const link = (path: string) => `${p.site}/${p.locale}${path}?utm_source=tg_channel`;
  const saleName = p.saleId ? c.sales[p.saleId] : undefined;
  const top = [p.header, ...(p.main ? [esc(p.main)] : []), ...(saleName ? [`🛍 ${esc(c.sale(saleName))}`] : []), "", ...p.body, ""];
  const html = [...top, `<i>${c.note}</i>`, ...(p.ask ? [c2.ask] : [])].join("\n");
  const buttons = [{ text: c.all, url: link("/drops") }, { text: c2.track, url: link("") }];
  const photos = p.items.every((m) => m.imageUrl) ? p.items.map((m) => m.imageUrl!).slice(0, 10) : [];
  const caption = photos.length === p.items.length && photos.length
    ? [...top, `<i>${c.note}</i>`, ...(p.ask ? [c2.ask] : []), "", buttons.map((b) => `<a href="${b.url}">${esc(b.text)}</a>`).join(" · ")].join("\n")
    : null;
  return { html, buttons, photos, caption: caption && visibleLength(caption) <= 1024 ? caption : null };
}

const visibleLength = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&(amp|lt|gt|quot);/g, "_").length;

/** Photos with the list as their caption when possible; the text with buttons otherwise, or when the album fails. */
export async function sendChannelPost(token: string, chat: string, p: Post): Promise<"album" | "text"> {
  if (p.caption && p.photos.length) {
    try {
      await sendTelegramAlbum(token, chat, p.photos, p.caption);
      return "album";
    } catch (e) {
      // A late answer may have arrived: never risk a second copy.
      if (e instanceof DeliveryError && /no answer in time/.test(e.message)) throw e;
      console.error(`channel album failed, sending text: ${e}`);
    }
  }
  await sendTelegram(token, chat, p);
  return "text";
}

/** A day with no drop today: the week's drops. */
export function renderChannelPost(p: { locale: Locale; movers: Line[]; site: string; day: string; saleId: string | null }): Post {
  return post({ ...p, header: `📉 <b>${copy[p.locale].title}</b> · ${ddmm(p.day)}`, main: mainBySaving(p.movers, p.locale, true), body: lines(p.movers, p.locale, p.site), items: p.movers });
}

/** Tuesday–Sunday: today's drops, biggest percent first. */
export function renderDailyPost(p: { locale: Locale; drops: Line[]; site: string; day: string; saleId: string | null }): Post {
  return post({ ...p, header: `📉 <b>${copy2[p.locale].today}</b> · ${ddmm(p.day)}`, main: mainBySaving(p.drops, p.locale, false), body: lines(p.drops, p.locale, p.site), items: p.drops });
}

/** Monday: the week in review. Empty sections are left out; null when there is nothing at all. */
export function renderWeeklyPost(p: { locale: Locale; pct: Line[]; tenge: Line[]; up: Line[]; site: string; day: string }): Post | null {
  if (!p.pct.length && !p.tenge.length && !p.up.length) return null;
  const c2 = copy2[p.locale];
  const n1 = p.pct.length, n2 = n1 + p.tenge.length;
  const sections = [
    p.pct.length ? [`📉 <b>${c2.weekPct}</b>`, "", ...lines(p.pct, p.locale, p.site)] : [],
    p.tenge.length ? [`💰 <b>${c2.weekTenge}</b>`, "", ...lines(p.tenge, p.locale, p.site, n1, true)] : [],
    p.up.length ? [`📈 <b>${c2.weekUp}</b>`, "", ...lines(p.up, p.locale, p.site, n2)] : [],
  ].filter((x) => x.length);
  const body = sections.flatMap((x, i) => (i ? ["", ...x] : x));
  const top = p.pct[0];
  const main = top ? (top.pct <= -50 ? c2.mainHalf(nameOf(top, p.locale), formatTenge(top.now, p.locale)) : c2.mainPct(nameOf(top, p.locale), Math.abs(top.pct))) : mainBySaving(p.tenge, p.locale, true);
  return post({ locale: p.locale, site: p.site, saleId: null, header: `🧾 <b>${c2.week}</b> · ${ddmm(p.day)}`, main, body, items: [...p.pct, ...p.tenge, ...p.up], ask: true });
}

/**
 * What goes into a post: no «+ подарок» bundles (a gift listing's price is not the product's, 6 Dec 2026), and one
 * colour of a model at the same price (9 Dec: two Galaxy A07S colours one under the other).
 */
export function pickForChannel<T extends Line>(ms: T[], n: number, skip: Set<string> = new Set()): T[] {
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

/** Monday in Almaty: the weekly post's day. */
export const isWeeklyDay = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay() === 1;
