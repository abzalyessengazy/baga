import { formatTenge, isPermanentHttpStatus, lowerTargetOffer } from "@baga/core";
import { lateCheck } from "./lateCheck";
import { DeliveryError } from "./telegram";

/** Email alert texts (like telegram.ts, the worker's copy lives next to its sender). */
type Locale = "ru" | "kk";
const copy = {
  ru: {
    firstSubject: (title: string) => `Проверили цену: ${title}`,
    targetSubject: (title: string) => `Цена дошла до вашей: ${title}`,
    firstLead: "Проверили цену товара, за которым вы следите.",
    gap: "До вашей цены",
    below: "Ниже вашей на",
    low30: "Самая низкая за 30 дней",
    checkNote: "Цены на Kaspi меняются быстро: проверьте перед покупкой.",
    checked: "Проверено",
    targetLead: "Цена опустилась до вашей.",
    waitNote: "Напишем, как только цена опустится до вашей.",
    hitNote: "Цена уже не выше вашей.",
    now: "Сейчас на Kaspi",
    target: "Ваша цена",
    seller: "Продавец",
    sellers: "Продавцов",
    noOffers: "сейчас нет в продаже",
    buy: "Открыть на Kaspi",
    stop: "Не присылать письма",
    footer: "Вы получили это письмо, потому что следите за ценой в BAĞA и подтвердили этот адрес.",
    askSubject: (title: string) => `Вы купили? ${title}`,
    askLead: "Недавно цена дошла до вашей. Ответьте одним нажатием — так мы поймём, помогает ли BAĞA.",
    askYes: "Да, купил(а)",
    askLater: "Пока нет",
    askNo: "Нет, передумал(а)",
    waitSubject: (title: string) => `Всё ещё ждёте эту цену? ${title}`,
    waitLead: "Цена на Kaspi пока выше вашей. Если цена больше не нужна или хочется поставить другую — это пара нажатий.",
    waitBelowLow: (pct: number) => `Ваша цена на ${pct}% ниже самой низкой за 30 дней.`,
    waitChange: "Изменить мою цену",
    waitMy: "Мои товары: убрать товар",
  },
  kk: {
    firstSubject: (title: string) => `Бағаны тексердік: ${title}`,
    targetSubject: (title: string) => `Баға сіздің бағаңызға жетті: ${title}`,
    firstLead: "Сіз бақылап отырған тауардың бағасын тексердік.",
    gap: "Сіздің бағаңызға дейін",
    below: "Сіздің бағаңыздан төмен",
    low30: "30 күндегі ең төмен баға",
    checkNote: "Kaspi-дегі баға тез өзгереді: сатып алар алдында тексеріңіз.",
    checked: "Тексерілді",
    targetLead: "Баға сіз белгілеген деңгейге түсті.",
    waitNote: "Баға сіздің бағаңызға дейін түскен бойда жазамыз.",
    hitNote: "Баға сіздің бағаңыздан жоғары емес.",
    now: "Қазір Kaspi-де",
    target: "Сіздің бағаңыз",
    seller: "Сатушы",
    sellers: "Сатушылар",
    noOffers: "қазір сатылымда жоқ",
    buy: "Kaspi-де ашу",
    stop: "Хат жібермеу",
    footer: "Бұл хат BAĞA-да бағаны бақылап, осы адресті растағаныңыз үшін келді.",
    askSubject: (title: string) => `Сатып алдыңыз ба? ${title}`,
    askLead: "Жақында баға сіздің бағаңызға жетті. Бір рет басып жауап беріңіз — BAĞA көмектесе ме, соны түсінеміз.",
    askYes: "Иә, сатып алдым",
    askLater: "Әзірге жоқ",
    askNo: "Жоқ, ойымнан қайттым",
    waitSubject: (title: string) => `Бұл бағаны әлі күтесіз бе? ${title}`,
    waitLead: "Kaspi-дегі баға әзірге сіздің бағаңыздан жоғары. Баға енді керек болмаса немесе басқа баға қойғыңыз келсе — бірнеше рет басу жеткілікті.",
    waitBelowLow: (pct: number) => `Сіздің бағаңыз 30 күндегі ең төмен бағадан ${pct}% төмен.`,
    waitChange: "Бағамды өзгерту",
    waitMy: "Менің тауарларым: тауарды алып тастау",
  },
} as const;

export interface AlertEmail {
  type: "first_price" | "target_reached"; locale: Locale; title: string; price: number | null; target: number | null;
  seller: string | null; offerCount: number; productUrl: string; kaspiUrl: string; stopUrl: string;
  /** Card extras (16 Nov): the lowest daily price of the last 30 days, the product photo, «Мои товары». */
  low30?: number | null; imageUrl?: string | null; myUrl?: string;
  /** When the alert's price was seen, and when it goes out (lateCheck: dated only on a later day). */
  checkedAt?: Date | null; now?: Date;
}

/**
 * An alert as a short plain letter (the owner, 29 Nov 2026: the 3-day note landed in Gmail's Promotions tab). Gmail
 * sorts by how a message looks, so an alert reads like a note from a person: no photo, no coloured buttons, no emoji,
 * one link (Kaspi, where the person buys; our /go link counts the click) and the unsubscribe link. Same facts as
 * before: today's price, the person's target and the gap, the 30-day low, the seller. Observed prices only.
 * The first-price letter has the product photo back (the owner, 18 Dec 2026), plain and not a link; target alerts stay
 * without one.
 */
export function renderAlertEmail(p: AlertEmail) {
  const c = copy[p.locale];
  const f = (n: number) => formatTenge(n, p.locale);
  const first = p.type === "first_price";
  const note = first ? (p.price !== null && p.target !== null && p.price <= p.target ? c.hitNote : c.waitNote) : c.checkNote;
  const gap = p.price !== null && p.target !== null && p.price !== p.target
    ? p.price > p.target
      ? { label: c.gap, value: `${f(p.price - p.target)} (−${Math.max(1, Math.round(((p.price - p.target) / p.price) * 100))}%)` }
      : { label: c.below, value: f(p.target - p.price) }
    : null;
  const late = first ? null : lateCheck(p.checkedAt, p.now);
  const lines: [string, string][] = [
    [c.now, p.price !== null ? f(p.price) : c.noOffers],
    ...(p.target !== null ? [[c.target, f(p.target)] as [string, string]] : []),
    ...(gap ? [[gap.label, gap.value] as [string, string]] : []),
    ...(p.low30 && p.price !== null && p.low30 < p.price ? [[c.low30, f(p.low30)] as [string, string]] : []),
    ...(p.seller && !first ? [[c.seller, p.seller] as [string, string]] : []),
    ...(p.offerCount && first ? [[c.sellers, String(p.offerCount)] as [string, string]] : []),
    ...(late ? [[c.checked, late] as [string, string]] : []),
  ];
  const photo = first && p.imageUrl
    ? `<p style="margin:0 0 12px"><img src="${escapeHtml(p.imageUrl)}" width="120" height="120" alt="${escapeHtml(p.title)}" style="display:block;width:120px;height:120px;object-fit:contain"></p>\n`
    : "";
  const sans = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif";
  const html = `<!doctype html><html lang="${p.locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:16px;font-family:${sans};font-size:15px;line-height:1.5;color:#1d2025">
<div style="max-width:520px">
<p style="margin:0 0 12px">${first ? c.firstLead : c.targetLead}</p>
${photo}<p style="margin:0 0 12px"><b>${escapeHtml(p.title)}</b></p>
<p style="margin:0 0 12px">${lines.map(([k, v], i) => `${k}: ${i === 0 ? `<b>${escapeHtml(v)}</b>` : escapeHtml(v)}`).join("<br>")}</p>
<p style="margin:0 0 12px">${note}</p>
<p style="margin:0 0 20px"><a href="${escapeHtml(p.kaspiUrl)}" style="color:#5b47e0">${c.buy}</a></p>
<p style="margin:0;font-size:12px;color:#6b6f76">— BAĞA<br>${c.footer} <a href="${escapeHtml(p.stopUrl)}" style="color:#6b6f76">${c.stop}</a></p>
</div></body></html>`;
  const text = [
    first ? c.firstLead : c.targetLead, "", p.title, "",
    ...lines.map(([k, v]) => `${k}: ${v}`),
    "", note, "", `${c.buy}: ${p.kaspiUrl}`, "", "— BAĞA", c.footer, `${c.stop}: ${p.stopUrl}`,
  ].join("\n");
  return { subject: first ? c.firstSubject(p.title) : c.targetSubject(p.title), html, text };
}

/**
 * The sender of newsletter-like emails (the 3-day note, one-off messages such as the Black Friday results): the
 * alerts' address with the name part «news» (EMAIL_NEWS_FROM overrides). Two addresses let Gmail judge them apart, so
 * a note sorted into Promotions does not pull the alerts there (the owner, 29 Nov 2026).
 */
export function newsSender(alertsFrom: string, override?: string | null): string {
  if (override?.trim()) return override.trim();
  return alertsFrom.replace(/[^<\s@]+@/, "news@");
}

/**
 * "Вы купили?" a day after a target alert (migration 0011). Each answer links to the website's answer page, which
 * records it only after a press there, so mail scanners that open links cannot answer for the reader.
 */
export function renderBoughtEmail(p: { locale: Locale; title: string; answerUrl: (a: "yes" | "later" | "no") => string; stopUrl: string }) {
  const c = copy[p.locale];
  const btn = (a: "yes" | "later" | "no", label: string, main: boolean) =>
    `<a href="${escapeHtml(p.answerUrl(a))}" style="display:block;margin-top:8px;padding:12px 16px;text-decoration:none;border-radius:4px;${main
      ? "background:#5b47e0;color:#fff" : "background:#fff;color:#1d2025;border:1px solid #b9bcc2"}">${label}</a>`;
  const html = `<!doctype html><html lang="${p.locale}"><body style="margin:0;background:#e4e6e9;font-family:Menlo,Consolas,monospace;color:#1d2025">
<table role="presentation" width="100%" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="360" style="background:#fbfbf8;padding:24px;border-radius:4px">
<tr><td style="font-size:20px;font-weight:700;letter-spacing:2px;text-align:center">BAĞA</td></tr>
<tr><td style="padding:16px 0;border-bottom:1px dashed #b9bcc2"><strong>${escapeHtml(p.title)}</strong><br><br>${c.askLead}</td></tr>
<tr><td style="padding-top:12px;text-align:center">${btn("yes", c.askYes, true)}${btn("later", c.askLater, false)}${btn("no", c.askNo, false)}</td></tr>
<tr><td style="padding-top:16px;text-align:center;font-size:13px"><a href="${escapeHtml(p.stopUrl)}" style="color:#5d6168">${c.stop}</a></td></tr>
<tr><td style="padding-top:20px;font-size:11px;color:#8a8e95;text-align:center">${c.footer}</td></tr>
</table></td></tr></table></body></html>`;
  const text = [
    p.title, "", c.askLead, "",
    `${c.askYes}: ${p.answerUrl("yes")}`, `${c.askLater}: ${p.answerUrl("later")}`, `${c.askNo}: ${p.answerUrl("no")}`,
    "", `${c.stop}: ${p.stopUrl}`, "", c.footer,
  ].join("\n");
  return { subject: c.askSubject(p.title), html, text };
}

/**
 * «Всё ещё ждёте?» by email (packages/core/src/waiting.ts): the same numbers as the Telegram question, with links to the
 * product (change the target) and «Мои товары» (remove it). Opening either counts as a visit, which wakes the tracking.
 */
export function renderWaitingEmail(p: { locale: Locale; title: string; target: number | null; current: number | null; low30: number | null; productUrl: string; myUrl: string; stopUrl: string }) {
  const c = copy[p.locale];
  const low = lowerTargetOffer(p.target, p.low30);
  const note = low !== null && p.target !== null ? c.waitBelowLow(Math.round(((low - p.target) / low) * 100)) : null;
  const rows: [string, string][] = [
    ...(p.target !== null ? [[c.target, formatTenge(p.target)] as [string, string]] : []),
    ...(p.current !== null ? [[c.now, formatTenge(p.current)] as [string, string]] : []),
    ...(p.low30 !== null ? [[c.low30, formatTenge(p.low30)] as [string, string]] : []),
  ];
  const link = (href: string, label: string, main: boolean) =>
    `<a href="${escapeHtml(href)}" style="display:block;margin-top:8px;padding:12px 16px;text-decoration:none;border-radius:4px;${main
      ? "background:#5b47e0;color:#fff" : "background:#fff;color:#1d2025;border:1px solid #b9bcc2"}">${escapeHtml(label)}</a>`;
  const html = `<!doctype html><html lang="${p.locale}"><body style="margin:0;background:#e4e6e9;font-family:Menlo,Consolas,monospace;color:#1d2025">
<table role="presentation" width="100%" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="360" style="background:#fbfbf8;padding:24px;border-radius:4px">
<tr><td style="font-size:20px;font-weight:700;letter-spacing:2px;text-align:center">BAĞA</td></tr>
<tr><td style="padding:16px 0 8px"><strong>${escapeHtml(p.title)}</strong></td></tr>
${rows.map(([k, v]) => `<tr><td style="padding:2px 0">${escapeHtml(k)}: <strong>${escapeHtml(v)}</strong></td></tr>`).join("\n")}
<tr><td style="padding:12px 0 16px;border-bottom:1px dashed #b9bcc2">${note ? `${escapeHtml(note)}<br><br>` : ""}${escapeHtml(c.waitLead)}</td></tr>
<tr><td style="padding-top:12px;text-align:center">${link(p.productUrl, c.waitChange, true)}${link(p.myUrl, c.waitMy, false)}</td></tr>
<tr><td style="padding-top:16px;text-align:center;font-size:13px"><a href="${escapeHtml(p.stopUrl)}" style="color:#5d6168">${c.stop}</a></td></tr>
<tr><td style="padding-top:20px;font-size:11px;color:#8a8e95;text-align:center">${c.footer}</td></tr>
</table></td></tr></table></body></html>`;
  const text = [
    p.title, "", ...rows.map(([k, v]) => `${k}: ${v}`), "", ...(note ? [note, ""] : []), c.waitLead, "",
    `${c.waitChange}: ${p.productUrl}`, `${c.waitMy}: ${p.myUrl}`, "", `${c.stop}: ${p.stopUrl}`, "", c.footer,
  ].join("\n");
  return { subject: c.waitSubject(p.title), html, text };
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
}

/**
 * Resend API. `oneClickUrl` takes the RFC 8058 one-click POST (List-Unsubscribe-Post), which Gmail and Yahoo
 * expect from bulk senders. `idempotencyKey` (the notification's own key) makes Resend drop a repeat of the same
 * email for 24 hours, so a retry after a crash cannot send it twice. Throws a DeliveryError on failure.
 */
export async function sendViaResend(apiKey: string, from: string, to: string, msg: { subject: string; html: string; text: string }, oneClickUrl: string, idempotencyKey: string) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey.slice(0, 256) },
    body: JSON.stringify({
      from, to, subject: msg.subject, html: msg.html, text: msg.text,
      headers: { "List-Unsubscribe": `<${oneClickUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new DeliveryError(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`, isPermanentHttpStatus(res.status));
  return (await res.json()) as { id: string };
}
