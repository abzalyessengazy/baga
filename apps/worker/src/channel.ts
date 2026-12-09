import { formatTenge, shortTitle } from "@baga/core";
import { CHANNEL } from "@baga/db";
import type { Mover, CheaperThere } from "@baga/db";
import { sendTelegram, sendTelegramAlbum, sendTelegramPhotos, DeliveryError, type TelegramButton } from "./telegram";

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
export { CHANNEL } from "@baga/db";

const copy2 = {
  ru: {
    today: "Подешевели сегодня",
    week: "Итоги недели",
    weekPct: "Подешевели сильнее всего",
    weekTenge: "Больше всего в тенге",
    weekUp: "Подорожали",
    track: "Следить за своей ценой",
    ask: "💬 Что выбираете? Пишите в комментариях",
    stores: "Дешевле, чем на Kaspi",
    storeChecked: (d: string) => `проверено ${d}`,
    storeNote: "Цены Kaspi и магазинов по нашим проверкам",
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
    stores: "Kaspi-ден арзан",
    storeChecked: (d: string) => `тексерілді ${d}`,
    storeNote: "Kaspi мен дүкендердің бағалары, өз тексеруіміз бойынша",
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

function post(p: { locale: Locale; site: string; header: string; main: string | null; saleId: string | null; body: string[]; items: Line[]; ask?: boolean; note?: string }): Post {
  const c = copy[p.locale], c2 = copy2[p.locale];
  const link = (path: string) => `${p.site}/${p.locale}${path}?utm_source=tg_channel`;
  const saleName = p.saleId ? c.sales[p.saleId] : undefined;
  const top = [p.header, ...(p.main ? [esc(p.main)] : []), ...(saleName ? [`🛍 ${esc(c.sale(saleName))}`] : []), "", ...p.body, ""];
  const note = p.note ?? c.note;
  const html = [...top, `<i>${note}</i>`, ...(p.ask ? [c2.ask] : [])].join("\n");
  const buttons = [{ text: c.all, url: link("/explore") }, { text: c2.track, url: link("") }];
  const photos = p.items.every((m) => m.imageUrl) ? p.items.map((m) => m.imageUrl!).slice(0, 10) : [];
  const caption = photos.length === p.items.length && photos.length
    ? [...top, `<i>${note}</i>`, ...(p.ask ? [c2.ask] : []), "", buttons.map((b) => `<a href="${b.url}">${esc(b.text)}</a>`).join(" · ")].join("\n")
    : null;
  return { html, buttons, photos: caption ? photos : [], caption: caption && visibleLength(caption) <= 1024 ? caption : null };
}

const visibleLength = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&(amp|lt|gt|quot);/g, "_").length;

/** Photos with the list as their caption when possible; the text with buttons otherwise, or when the album fails. */
export async function sendChannelPost(token: string, chat: string, p: Post): Promise<"album" | "text"> {
  if (p.photos.length) {
    try {
      // A list too long for a caption (1024 characters, the weekly post): the photos first, the text with its buttons under them.
      if (p.caption) { await sendTelegramAlbum(token, chat, p.photos, p.caption); return "album"; }
      await sendTelegramPhotos(token, chat, p.photos);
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
/** The weekly post's stores, in this order (the owner, 9 Dec 2026). */
const STORE_ORDER = ["halyk", "sulpak", "technodom"];

/** «🏪 Дешевле, чем на Kaspi»: per store, its name and the latest check day, then each product: Kaspi's price → the store's. */
function storeLines(rows: CheaperThere[], locale: Locale, site: string): string[] {
  const c2 = copy2[locale], f = (n: number) => formatTenge(n, locale);
  const link = (id: string) => `${site}/${locale}/p/${id}?utm_source=tg_channel`;
  const day = (d: Date) => new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", timeZone: "Asia/Almaty" }).format(d);
  const stores = [...new Set(rows.map((r) => r.store))].sort((a, b) => (STORE_ORDER.indexOf(a) + 99) % 99 - (STORE_ORDER.indexOf(b) + 99) % 99);
  if (!stores.length) return [];
  return [`🏪 <b>${c2.stores}</b>`, ...stores.flatMap((st) => {
    const rs = rows.filter((r) => r.store === st);
    const oldest = rs.reduce((a, r) => (r.observedAt < a ? r.observedAt : a), rs[0]!.observedAt);
    return ["", `<b>${esc(rs[0]!.storeName)}</b> · ${c2.storeChecked(day(oldest))}`, ...rs.flatMap((r) => [
      `• <a href="${link(r.externalId)}">${esc(channelName((locale === "kk" && r.titleKk) || r.title))}</a>`,
      `Kaspi ${f(r.kaspiPrice)} → <b>${f(r.storePrice)}</b> · 🔻${Math.abs(r.pct)}%`,
    ])];
  })];
}

export function renderWeeklyPost(p: { locale: Locale; pct: Line[]; tenge: Line[]; up: Line[]; stores?: CheaperThere[]; site: string; day: string }): Post | null {
  const stores = storeLines(p.stores ?? [], p.locale, p.site);
  if (!p.pct.length && !p.tenge.length && !p.up.length && !stores.length) return null;
  const c2 = copy2[p.locale];
  const n1 = p.pct.length, n2 = n1 + p.tenge.length;
  const sections = [
    p.pct.length ? [`📉 <b>${c2.weekPct}</b>`, "", ...lines(p.pct, p.locale, p.site)] : [],
    p.tenge.length ? [`💰 <b>${c2.weekTenge}</b>`, "", ...lines(p.tenge, p.locale, p.site, n1, true)] : [],
    p.up.length ? [`📈 <b>${c2.weekUp}</b>`, "", ...lines(p.up, p.locale, p.site, n2)] : [],
    stores,
  ].filter((x) => x.length);
  const body = sections.flatMap((x, i) => (i ? ["", ...x] : x));
  const top = p.pct[0];
  const main = top ? (top.pct <= -50 ? c2.mainHalf(nameOf(top, p.locale), formatTenge(top.now, p.locale)) : c2.mainPct(nameOf(top, p.locale), Math.abs(top.pct))) : mainBySaving(p.tenge, p.locale, true);
  return post({ locale: p.locale, site: p.site, saleId: null, header: `🧾 <b>${c2.week}</b> · ${ddmm(p.day)}`, main, body, items: [...p.pct, ...p.tenge, ...p.up], ask: true, note: stores.length ? c2.storeNote : undefined });
}

export { pickForChannel } from "@baga/db";

/** Monday in Almaty: the weekly post's day. */
export const isWeeklyDay = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay() === 1;

/**
 * Monday as one picture (the owner, 9 Dec 2026: the text tables were «really hard to read»): the site draws the week's
 * tables (/api/week-card, the same selection), Telegram fetches it; the caption is the header, «💡 Главное» and the
 * question, with the two buttons. When the picture cannot be sent, the full text post instead.
 */
export function weeklyCard(full: Post, site: string, locale: Locale, day: string): { photo: string; caption: string; buttons: TelegramButton[] } {
  const lines = full.html.split("\n");
  const caption = [lines[0]!, ...(lines[1]?.startsWith("💡") ? [lines[1]] : []), "", copy2[locale].ask].join("\n");
  return { photo: `${site}/api/week-card?l=${locale}&d=${day}`, caption, buttons: full.buttons };
}

export async function sendWeeklyCard(token: string, chat: string, card: { photo: string; caption: string; buttons: TelegramButton[] }, full: Post): Promise<"card" | "album" | "text"> {
  const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chat, photo: card.photo, caption: card.caption, parse_mode: "HTML", reply_markup: { inline_keyboard: card.buttons.map((b) => [b]) } }),
    signal: AbortSignal.timeout(60_000),
  }).catch((e: Error) => {
    // No answer in time: the picture may have arrived, so no second copy.
    if (e.name === "TimeoutError" || e.name === "AbortError") throw new DeliveryError("telegram weekly card: no answer in time", true);
    return null;
  });
  const body = (await res?.json().catch(() => ({}))) as { ok?: boolean; description?: string } | undefined;
  if (res?.ok && body?.ok) return "card";
  console.error(`weekly card failed (${res?.status} ${body?.description ?? ""}), sending the text post`);
  return sendChannelPost(token, chat, full);
}
