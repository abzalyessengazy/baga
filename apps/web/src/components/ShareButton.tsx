"use client";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { track } from "@/lib/analytics";

/**
 * «Поделиться» (the owner, 6 Dec 2026): the phone's own share sheet (iPhone, Android: WhatsApp, Telegram, messages…)
 * through the Web Share API; where there is none (most desktops, some in-app browsers), a small menu with WhatsApp,
 * Telegram and «Скопировать ссылку». The shared link carries utm_source=share, so visits it brings show up as a
 * source; each share is a funnel step (migration 0050) whose detail is the way it went.
 */
export function ShareButton({ path, text, externalId, label }: {
  /** Path without the locale, e.g. "/p/123" or "" for the home page. */
  path: string;
  text: string;
  externalId?: string;
  /** The visible label; with none, the label shows only when the button stands alone (CSS). */
  label?: string;
}) {
  const t = useTranslations("share");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, [open]);

  const url = () => `${location.origin}/${locale}${path}?utm_source=share`;
  const done = (how: string) => track("share", { externalId, detail: how });

  async function onShare() {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ text, url: url() });
        done("native");
      } catch (e) {
        // Cancelled by the person: nothing to do. Any other failure: offer the menu.
        if ((e as Error)?.name !== "AbortError") setOpen(true);
      }
      return;
    }
    setOpen((o) => !o);
  }

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(`${text} ${url()}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      done("copy");
    } catch {
      setCopied(false);
    }
  }

  const msg = () => encodeURIComponent(`${text} ${url()}`);
  return (
    <div className="share" ref={box}>
      <button type="button" className={label ? "btn share-btn has-label" : "btn share-btn"} onClick={onShare}
        aria-label={t("button")} aria-expanded={open} aria-haspopup="menu">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3v12" /><path d="m7 8 5-5 5 5" /><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
        </svg>
        <span className="share-label">{label ?? t("button")}</span>
      </button>
      {open && (
        <div className="share-menu" role="menu">
          <a role="menuitem" href={`https://wa.me/?text=${msg()}`} target="_blank" rel="noopener" onClick={() => { done("whatsapp"); setOpen(false); }}>WhatsApp</a>
          <a role="menuitem" href={`https://t.me/share/url?url=${encodeURIComponent(url())}&text=${encodeURIComponent(text)}`} target="_blank" rel="noopener"
            onClick={() => { done("telegram"); setOpen(false); }}>Telegram</a>
          <button role="menuitem" type="button" onClick={onCopy}>{copied ? t("copied") : t("copy")}</button>
        </div>
      )}
    </div>
  );
}
