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
 * icons, no counts, no link preview). Tuesday, Wednesday and Friday to Sunday: today's drops by our own checks that are also drops against
 * a week ago (a one-day spike that came back is not a drop); on a day with none, the week's drops. Monday: the week in
 * review; Thursday: what is cheaper at other stores than on Kaspi. One line per product: the change, the name, today's lowest price. Observed prices only; never a forecast.
 */
export { CHANNEL } from "@baga/db";

const copy2 = {
  ru: {
    today: "Подешевели сегодня",
    week: "Итоги недели",
    weekUp: "Подорожали",
    track: "Следить за своей ценой",
    ask: "💬 Что выбираете? Пишите в комментариях",
    stores: "Дешевле, чем на Kaspi",
    storeChecked: (d: string) => `проверено ${d}`,
    storeNote: "Цены Kaspi и магазинов по нашим проверкам",
    mainDay: (name: string, diff: string) => `💡 Главное: ${name} — на ${diff} дешевле, чем вчера`,
    mainWeekTenge: (name: string, diff: string) => `💡 Главное: ${name} — на ${diff} дешевле, чем неделю назад`,
    mainHalf: (name: string, now: string) => `💡 Главное: ${name} — вдвое дешевле, чем неделю назад: ${now}`,
    mainStore: (name: string, store: string, diff: string) => `💡 Главное: ${name} в ${store} — на ${diff} дешевле, чем на Kaspi`,
    mainPct: (name: string, pct: number) => `💡 Главное: ${name} — на ${pct}% дешевле, чем неделю назад`,
  },
  kk: {
    today: "Бүгін арзандағандар",
    week: "Апта қорытындысы",
    weekUp: "Қымбаттағандар",
    track: "Өз бағаңызды бақылау",
    ask: "💬 Не таңдап жүрсіз? Пікірлерде жазыңыз",
    stores: "Kaspi-ден арзан",
    storeChecked: (d: string) => `тексерілді ${d}`,
    storeNote: "Kaspi мен дүкендердің бағалары, өз тексеруіміз бойынша",
    mainDay: (name: string, diff: string) => `💡 Басты жаңалық: ${name} — кешегіден ${diff} арзан`,
    mainWeekTenge: (name: string, diff: string) => `💡 Басты жаңалық: ${name} — бір апта бұрынғыдан ${diff} арзан`,
    mainHalf: (name: string, now: string) => `💡 Басты жаңалық: ${name} — бір апта бұрынғыдан екі есе арзан: ${now}`,
    mainStore: (name: string, store: string, diff: string) => `💡 Басты жаңалық: ${name} ${store}-да Kaspi-ден ${diff} арзан`,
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

/**
 * Monday: «🧾 Итоги недели» in the daily post's look (the owner, 9 Dec 2026: the tables were «really hard to read»):
 * the week's top drops with photos, and the rises in one line. Null when nothing moved.
 */
export function renderWeeklyPost(p: { locale: Locale; pct: Line[]; up: Line[]; site: string; day: string }): Post | null {
  if (!p.pct.length) return null;
  const c2 = copy2[p.locale], f = (n: number) => formatTenge(n, p.locale);
  const top = p.pct[0]!;
  const main = top.pct <= -50 ? c2.mainHalf(nameOf(top, p.locale), f(top.now)) : c2.mainPct(nameOf(top, p.locale), Math.abs(top.pct));
  const up = p.up.length ? ["", `📈 ${c2.weekUp}: ${p.up.map((m) => `<a href="${p.site}/${p.locale}/p/${m.externalId}?utm_source=tg_channel">${esc(nameOf(m, p.locale))}</a> +${Math.abs(m.pct)}%`).join(", ")}`] : [];
  return post({ locale: p.locale, site: p.site, saleId: null, header: `🧾 <b>${c2.week}</b> · ${ddmm(p.day)}`, main, body: [...lines(p.pct, p.locale, p.site), ...up], items: p.pct, ask: true });
}

/** The stores, in this order, each with its colour mark (the owner, 9 Dec 2026). */
const STORES: Record<string, { order: number; mark: string }> = { halyk: { order: 0, mark: "🟢" }, sulpak: { order: 1, mark: "🔴" }, technodom: { order: 2, mark: "🟠" } };

/**
 * Thursday: «🏪 Дешевле, чем на Kaspi» (the owner, 9 Dec 2026): per store (Halyk Market, Sulpak, Technodom) up to
 * CHANNEL.storesPer products that are cheaper there than on Kaspi now, the store's check day, photos on top. Exact
 * matches only, both prices observed (cheaperThanKaspi). Null when there is none.
 */
export function renderStoresPost(p: { locale: Locale; rows: CheaperThere[]; site: string; day: string }): Post | null {
  if (!p.rows.length) return null;
  const c2 = copy2[p.locale], f = (n: number) => formatTenge(n, p.locale);
  const link = (id: string) => `${p.site}/${p.locale}/p/${id}?utm_source=tg_channel`;
  const day = (d: Date) => new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", timeZone: "Asia/Almaty" }).format(d);
  const stores = [...new Set(p.rows.map((r) => r.store))].sort((a, b) => (STORES[a]?.order ?? 9) - (STORES[b]?.order ?? 9));
  const ordered = stores.flatMap((st) => p.rows.filter((r) => r.store === st));
  let n = 0;
  const body = stores.flatMap((st, si) => {
    const rs = ordered.filter((r) => r.store === st);
    const oldest = rs.reduce((a, r) => (r.observedAt < a ? r.observedAt : a), rs[0]!.observedAt);
    return [...(si ? [""] : []), `${STORES[st]?.mark ?? "🏪"} <b>${esc(rs[0]!.storeName)}</b> · ${c2.storeChecked(day(oldest))}`, ...rs.flatMap((r) => [
      `${NUM[n++] ?? "•"} <a href="${link(r.externalId)}">${esc(channelName((p.locale === "kk" && r.titleKk) || r.title))}</a>`,
      `Kaspi ${f(r.kaspiPrice)} → <b>${f(r.storePrice)}</b> · 🔻${Math.abs(r.pct)}%`,
    ])];
  });
  const best = [...p.rows].sort((a, b) => (b.kaspiPrice - b.storePrice) - (a.kaspiPrice - a.storePrice))[0]!;
  const main = c2.mainStore(channelName((p.locale === "kk" && best.titleKk) || best.title), best.storeName, f(best.kaspiPrice - best.storePrice));
  const items = ordered.map((r) => ({ externalId: r.externalId, title: r.title, titleKk: r.titleKk, imageUrl: r.imageUrl, was: r.kaspiPrice, now: r.storePrice, pct: r.pct }));
  return post({ locale: p.locale, site: p.site, saleId: null, header: `🏪 <b>${c2.stores}</b> · ${ddmm(p.day)}`, main, body, items, ask: true, note: c2.storeNote });
}

export { pickForChannel } from "@baga/db";

const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
/** Monday in Almaty: the weekly post's day. */
export const isWeeklyDay = (day: string) => weekday(day) === 1;
/** Thursday in Almaty: the stores post's day. */
export const isStoresDay = (day: string) => weekday(day) === 4;
