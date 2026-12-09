import { useTranslations } from "next-intl";

/** The home page's way to BAĞA's Telegram channel (the owner, 9 Dec 2026): the week's best drops, discussed with others. */
export function TelegramChannel() {
  const t = useTranslations("tgChannel");
  return (
    // Through /go/tg, which counts the click (migration 0052) and goes on to t.me.
    <a className="tg-channel" href="/go/tg?from=home" target="_blank" rel="noopener nofollow" aria-label={t("label")}>
      <span className="tg-channel-icon" aria-hidden>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M21.4 4.2 2.9 11.3c-1.3.5-1.2 1.2-.2 1.5l4.7 1.5 1.8 5.6c.2.6.4.8.9.8.4 0 .6-.2.8-.4l2.3-2.2 4.7 3.5c.9.5 1.5.2 1.7-.8l3.1-14.6c.3-1.3-.5-1.9-1.3-1.5ZM9.8 14.1l-.4 4.3-1.4-4.7 10-6.3c.5-.3.9 0 .5.3l-8.7 6.4Z" /></svg>
      </span>
      <span className="tg-channel-text">
        <b>{t("title")}</b>
        <small>{t("text")}</small>
      </span>
      <span className="tg-channel-go" aria-hidden>→</span>
    </a>
  );
}
