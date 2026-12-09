import type { TelegramButton } from "./telegram";
import { DIGEST_STOP_CALLBACK } from "./nudge-render";

/**
 * «Подпишитесь на канал», once, to everyone connected (the owner, 9 Dec 2026: «notification to all users who has linked
 * anything to subscribe to channel»). Says what the channel brings and that their own price alerts stay as they are.
 */
type Locale = "ru" | "kk";
/** Through the site's /go/tg, which counts the click by where it came from (migration 0052), then t.me/bagaappcom. */
export const channelLink = (site: string, from: "invite_tg" | "invite_email") => `${site}/go/tg?from=${from}`;
const copy = {
  ru: {
    title: "У BAĞA теперь есть Telegram-канал",
    lines: [
      "Каждый день — что подешевело на Kaspi по нашим проверкам. По понедельникам — итоги недели.",
      "Под постами можно обсуждать покупки и спрашивать, стоит ли брать.",
      "Ваши уведомления о цене приходят как раньше: канал их не заменяет.",
    ],
    open: "Подписаться на канал", stop: "🔕 Не присылать сводку",
    emailStop: "Не хотите получать такие письма?", emailStopLink: "Отписаться от сводок",
  },
  kk: {
    title: "BAĞA-ның енді Telegram-арнасы бар",
    lines: [
      "Күн сайын — Kaspi-де біздің тексеруіміз бойынша не арзандады. Дүйсенбі сайын — апта қорытындысы.",
      "Жазбалардың астында сатып алуды талқылап, алу керек пе деп сұрауға болады.",
      "Баға туралы хабарламаларыңыз бұрынғыдай келеді: арна оларды алмастырмайды.",
    ],
    open: "Арнаға жазылу", stop: "🔕 Жиынтықты жібермеу",
    emailStop: "Мұндай хаттар керек емес пе?", emailStopLink: "Жиынтықтан бас тарту",
  },
} as const;

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

export function renderInviteTelegram(locale: Locale, site: string): { html: string; buttons: TelegramButton[]; previewUrl: null } {
  const c = copy[locale];
  const html = [`📣 <b>${c.title}</b>`, "", ...c.lines.map(esc).flatMap((l, i) => (i ? ["", l] : [l]))].join("\n");
  return { html, buttons: [{ text: c.open, url: channelLink(site, "invite_tg") }, { text: c.stop, callback_data: DIGEST_STOP_CALLBACK }], previewUrl: null };
}

export function renderInviteEmail(locale: Locale, stopUrl: string, site: string): { subject: string; html: string; text: string } {
  const c = copy[locale];
  const url = channelLink(site, "invite_email");
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:15px;line-height:1.5;color:#15161a;max-width:560px">
<h1 style="font-size:20px;margin:0 0 12px">${esc(c.title)}</h1>
${c.lines.map((l) => `<p style="margin:0 0 12px">${esc(l)}</p>`).join("\n")}
<p style="margin:18px 0"><a href="${url}" style="background:#5b47e0;color:#fff;text-decoration:none;padding:12px 18px;border-radius:8px;display:inline-block;font-weight:700">${esc(c.open)}</a></p>
<p style="margin:0;color:#6b6d76;font-size:13px">${esc(c.emailStop)} <a href="${esc(stopUrl)}" style="color:#6b6d76">${esc(c.emailStopLink)}</a></p>
</div>`;
  const text = [c.title, "", ...c.lines, "", `${c.open}: ${url}`, "", `${c.emailStopLink}: ${stopUrl}`].join("\n");
  return { subject: c.title, html, text };
}
