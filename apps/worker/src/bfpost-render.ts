import { bfCounts, formatTenge, shortTitle } from "@baga/core";
import type { BfRow } from "@baga/db";
import type { TelegramButton } from "./telegram";
import { DIGEST_STOP_CALLBACK } from "./nudge-render";

/**
 * Black Friday results, once, to everyone connected (the owner, 29 Nov 2026: «just send to bots of connected users …
 * and also via email»). Only what /black-friday shows, from the same rows: the verdict counts, then the real discounts
 * whose crossed-out «discount» claims most beyond the real one, with Kaspi's price. Observed prices only.
 */
type Locale = "ru" | "kk";
const copy = {
  ru: {
    title: (real: number, checked: number) => `Чёрная пятница: настоящих скидок — ${real} из ${checked}`,
    how: "Мы сравнили цены Technodom, Sulpak и Halyk Market в распродажу с их же самой низкой ценой за 2 недели до неё.",
    real: "Настоящая скидка", same: "Цена как до распродажи", pricier: "Дороже, чем до распродажи",
    more: "Подорожало больше товаров, чем подешевело по-настоящему.",
    example: "Пример",
    line: (name: string, store: string, now: string, old: string, claimed: number, before: string, pct: number) =>
      `${name} в ${store} — ${now}, зачёркнуто ${old} («−${claimed}%»). До распродажи было ${before}: на самом деле −${pct}%.`,
    kaspi: (p: string) => `На Kaspi — ${p}.`,
    allIn: (s: string) => `Все настоящие скидки — в ${s}.`,
    until: "Распродажа идёт до 30 ноября. Весь список и цены Kaspi — на странице.",
    note: "Только цены, которые мы видели сами; бонусы, промокоды и рассрочка не учтены.",
    open: "Смотреть все скидки", stop: "🔕 Не присылать сводку",
    emailStop: "Не хотите получать такие письма?", emailStopLink: "Отписаться от сводок",
  },
  kk: {
    title: (real: number, checked: number) => `Қара жұма: ${checked} бағаның ішінде ${real} шынайы жеңілдік`,
    how: "Technodom, Sulpak және Halyk Market бағаларын сатылым кезінде олардың өз 2 апта бұрынғы ең төмен бағасымен салыстырдық.",
    real: "Шынайы жеңілдік", same: "Баға сатылымға дейінгідей", pricier: "Сатылымға дейінгіден қымбат",
    more: "Шынымен арзандағаннан гөрі қымбаттаған тауар көп.",
    example: "Мысал",
    line: (name: string, store: string, now: string, old: string, claimed: number, before: string, pct: number) =>
      `${name}, ${store}: ${now}, сызылған баға ${old} («−${claimed}%»). Сатылымға дейін ${before} болған: шын мәнінде −${pct}%.`,
    kaspi: (p: string) => `Kaspi-де — ${p}.`,
    allIn: (s: string) => `Барлық шынайы жеңілдік — ${s}-да.`,
    until: "Сатылым 30 қарашаға дейін. Толық тізім мен Kaspi бағалары — бетте.",
    note: "Тек өзіміз көрген бағалар; бонустар, промокодтар және бөліп төлеу ескерілмеген.",
    open: "Барлық жеңілдікті көру", stop: "🔕 Жиынтықты жібермеу",
    emailStop: "Мұндай хаттар керек емес пе?", emailStopLink: "Жиынтықтан бас тарту",
  },
} as const;

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

export interface BfPost { title: string; lines: string[]; examples: string[]; footer: string[]; link: string; open: string }

/** The content, shared by Telegram and email: counts, up to two examples, the page link with its source tag. */
export function bfPost(rows: BfRow[], locale: Locale, site: string, source: "tg_bf" | "email_bf"): BfPost | null {
  const c = copy[locale];
  const f = (n: number) => formatTenge(n, locale);
  const n = bfCounts(rows);
  if (!n.checked) return null;
  const real = rows.flatMap((r) => r.stores.filter((s) => s.check.kind === "real" && s.now !== null && s.check.before).map((s) => ({ r, s })));
  // The examples: where the crossed-out price claims the most beyond the real discount.
  const claimed = (x: (typeof real)[number]) => (x.s.nowOld && x.s.nowOld > x.s.now! ? Math.round((1 - x.s.now! / x.s.nowOld) * 100) : 0);
  const picked = real.filter((x) => claimed(x) > Math.abs(x.s.check.pct ?? 0)).sort((a, b) => (claimed(b) - Math.abs(b.s.check.pct ?? 0)) - (claimed(a) - Math.abs(a.s.check.pct ?? 0))).slice(0, 2);
  const examples = picked.map((x) => {
    const name = shortTitle((locale === "kk" && x.r.titleKk) || x.r.title);
    return `${c.line(name, x.s.name, f(x.s.now!), f(x.s.nowOld!), claimed(x), f(x.s.check.before!.low), Math.abs(x.s.check.pct!))} ${c.kaspi(f(x.r.kaspiNow))}`;
  });
  const stores = [...new Set(real.map((x) => x.s.name))];
  return {
    title: c.title(n.real, n.checked),
    lines: [c.how, `✅ ${c.real} — ${n.real}`, `➖ ${c.same} — ${n.same}`, `🔺 ${c.pricier} — ${n.pricier}`, ...(n.pricier > n.real ? [c.more] : [])],
    examples,
    footer: [...(stores.length === 1 ? [c.allIn(stores[0]!)] : []), c.until, c.note],
    link: `${site}/${locale}/black-friday?utm_source=${source}`,
    open: c.open,
  };
}

export function renderBfPostTelegram(p: BfPost, locale: Locale): { html: string; buttons: TelegramButton[]; previewUrl: string | null } {
  const c = copy[locale];
  const html = [
    `<b>${esc(p.title)}</b>`, "", esc(p.lines[0]!), "", ...p.lines.slice(1, 4).map(esc), ...(p.lines[4] ? ["", esc(p.lines[4])] : []),
    ...p.examples.flatMap((e) => ["", `<b>${c.example}:</b> ${esc(e)}`]),
    "", ...p.footer.slice(0, -1).map(esc), `<i>${esc(p.footer.at(-1)!)}</i>`,
  ].join("\n");
  return { html, buttons: [{ text: p.open, url: p.link }, { text: c.stop, callback_data: DIGEST_STOP_CALLBACK }], previewUrl: null };
}

export function renderBfPostEmail(p: BfPost, locale: Locale, stopUrl: string): { subject: string; html: string; text: string } {
  const c = copy[locale];
  const para = (s: string) => `<p style="margin:0 0 12px">${esc(s)}</p>`;
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:15px;line-height:1.5;color:#15161a;max-width:560px">
<h1 style="font-size:20px;margin:0 0 12px">${esc(p.title)}</h1>
${para(p.lines[0]!)}
<p style="margin:0 0 12px">${p.lines.slice(1, 4).map(esc).join("<br>")}</p>
${p.lines[4] ? para(p.lines[4]) : ""}
${p.examples.map((e) => `<p style="margin:0 0 12px"><b>${c.example}:</b> ${esc(e)}</p>`).join("\n")}
${p.footer.slice(0, -1).map(para).join("\n")}
<p style="margin:18px 0"><a href="${esc(p.link)}" style="background:#5b47e0;color:#fff;text-decoration:none;padding:12px 18px;border-radius:8px;display:inline-block;font-weight:700">${esc(p.open)}</a></p>
<p style="margin:0 0 12px;color:#6b6d76;font-size:13px">${esc(p.footer.at(-1)!)}</p>
<p style="margin:0;color:#6b6d76;font-size:13px">${esc(c.emailStop)} <a href="${esc(stopUrl)}" style="color:#6b6d76">${esc(c.emailStopLink)}</a></p>
</div>`;
  const text = [p.title, "", p.lines[0], "", ...p.lines.slice(1), ...p.examples.map((e) => `\n${c.example}: ${e}`), "", ...p.footer, "", `${p.open}: ${p.link}`, "", `${c.emailStopLink}: ${stopUrl}`].join("\n");
  return { subject: p.title, html, text };
}
