import postgres from "postgres";
import { connectionOptions } from "@baga/db";
import { env } from "./env";
import { renderInviteEmail, renderInviteTelegram } from "./channel-invite-render";
import { sendTelegram, chatGone } from "./telegram";
import { sendViaResend } from "./email";

/**
 * The Telegram channel invite, once, to everyone connected (the owner, 9 Dec 2026), run by hand:
 * .github/workflows/channel-invite.yml. Who: everyone who gets the 3-day note (digest on), by Telegram when linked,
 * else by confirmed email; not the team. Each person is claimed in `reminders` (topic channel_invite_tg by chat,
 * channel_invite_email by watcher id) before the send, so a second run never sends twice. `--dry` prints the messages
 * and the counts, sends nothing. `--team-test` sends to the team's own profiles only, unclaimed, «[Тест]» in the subject.
 */
const dry = process.argv.includes("--dry");
const teamTest = process.argv.includes("--team-test");
const viaTelegram = process.argv.includes("--telegram");
const emailKey = (id: string) => BigInt(`0x${id.replace(/-/g, "").slice(0, 15)}`).toString();
const url = process.env.DATABASE_URL?.trim();
if (!url) throw new Error("DATABASE_URL is not set");
const sql = postgres(url, { max: 1, idle_timeout: 5, ...connectionOptions(url) });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function claim(topic: string, id: string, locale: string): Promise<boolean> {
  await sql`insert into reminders (topic, chat_id, locale) values (${topic}, ${id}, ${locale}) on conflict do nothing`;
  return (await sql`update reminders set sent_at = now() where topic = ${topic} and chat_id = ${id} and sent_at is null`).count > 0;
}

async function main() {
  const site = env.siteUrl(), token = env.telegramBotToken(), key = env.resendApiKey();
  const people = await sql<{ id: string; locale: "ru" | "kk"; chatId: string | null; email: string | null; stopCode: string | null }[]>`
    select w.id::text, w.locale, w.telegram_chat_id::text as "chatId",
      case when w.email_confirmed_at is not null then w.email end as email, w.email_stop_code as "stopCode"
    from watchers w
    where w.digest and (w.telegram_chat_id is not null or w.email_confirmed_at is not null)
      and ${teamTest ? sql`w.internal` : sql`not coalesce(w.internal, false)`}
    order by w.id`;
  const byTg = people.filter((p) => p.chatId).length;
  const ru = people.filter((p) => p.locale === "ru").length;
  console.log(`[invite] ${people.length} people: ${byTg} by Telegram, ${people.length - byTg} by email; ${ru} ru, ${people.length - ru} kk${teamTest ? " (team test)" : ""}`);

  if (dry) {
    for (const l of ["ru", "kk"] as const) console.log(`\n--- telegram · ${l} ---\n${renderInviteTelegram(l, site).html}`);
    const e = renderInviteEmail("ru", `${site}/ru/email?digest=…`, site);
    console.log(`\n--- email · ru ---\nSubject: ${e.subject}\n${e.text}`);
    return;
  }

  let sent = 0, failed = 0, left = 0, skipped = 0;
  for (const w of people) {
    const channel = teamTest && viaTelegram ? (w.chatId && token ? "telegram" : null)
      : teamTest ? (w.email && w.stopCode && key ? "email" : w.chatId && token ? "telegram" : null)
      : (w.chatId && token ? "telegram" : w.email && w.stopCode && key ? "email" : null);
    if (!channel) { skipped++; continue; }
    if (!teamTest && !(await claim(channel === "telegram" ? "channel_invite_tg" : "channel_invite_email", channel === "telegram" ? w.chatId! : emailKey(w.id), w.locale))) { skipped++; continue; }
    try {
      if (channel === "telegram") await sendTelegram(token!, w.chatId!, renderInviteTelegram(w.locale, site));
      else {
        const msg = renderInviteEmail(w.locale, `${site}/${w.locale}/email?digest=${w.stopCode}`, site);
        if (teamTest) msg.subject = `[Тест] ${msg.subject}`;
        await sendViaResend(key!, env.newsFrom(), w.email!, msg, `${site}/api/digest-stop?c=${w.stopCode}`, `invite:${w.id}${teamTest ? `:test:${Date.now()}` : ""}`);
      }
      sent++;
    } catch (e) {
      if (channel === "telegram" && chatGone(e)) {
        left++;
        await sql`update watchers set telegram_chat_id = null where telegram_chat_id = ${w.chatId!}`.catch(() => undefined);
      } else { failed++; console.error(`[invite] ${channel} failed: ${e}`); }
    }
    await sleep(150);
  }
  console.log(`[invite] sent ${sent}, failed ${failed}, left ${left}, skipped ${skipped}`);
  if (failed) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => sql.end());
