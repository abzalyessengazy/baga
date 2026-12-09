"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { salePhase } from "@baga/core";
import { Link } from "@/i18n/navigation";

/** The product in the Black Friday video (marketing/bf-reel, posted 30 Nov 2026). */
const VIDEO_PRODUCT = "130445460";
const SEEN = "baga.fromVideo";
/** Closed, or one of its links used: never shown again in this browser (the owner, 9 Dec: «still there forever»). */
const OFF = "baga.fromVideoOff";

/**
 * For visitors from TikTok (the owner, 2 Dec 2026: on 1 Dec 40 TikTok visits, 2 opened a product, none tracked): the
 * case from the video one tap away, then the paste form for their own product. Read in the browser, so the cached
 * home page stays the same for everyone. Shown for the rest of the visit, until the visitor closes it or follows one
 * of its links; then never again in this browser. The Black Friday link goes once the sale's page is over.
 */
export function FromVideo() {
  const t = useTranslations("fromVideo");
  const [on, setOn] = useState(false);
  const off = () => { try { localStorage.setItem(OFF, "1"); } catch { /* private mode */ } setOn(false); };
  const [bfUp, setBfUp] = useState(false);
  useEffect(() => {
    try {
      if (localStorage.getItem(OFF)) return;
      setBfUp(salePhase(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Almaty" }).format(new Date())) !== null);
      const utm = new URLSearchParams(location.search).get("utm_source") ?? "";
      const ref = document.referrer ? new URL(document.referrer).hostname : "";
      const fromTiktok = /tiktok/i.test(utm) || /(^|\.)tiktok\.com$/i.test(ref);
      if (fromTiktok) sessionStorage.setItem(SEEN, "1");
      setOn(fromTiktok || sessionStorage.getItem(SEEN) === "1");
    } catch { /* private mode: no card */ }
  }, []);
  if (!on) return null;
  return (
    <aside className="from-video" aria-label={t("title")}>
      <button type="button" className="from-video-x" aria-label={t("close")} onClick={off}>×</button>
      <p className="from-video-title">{t("title")}</p>
      <Link href={`/p/${VIDEO_PRODUCT}`} className="from-video-case" onClick={off}>
        <span className="from-video-name">{t("product")}</span>
        <span className="from-video-go">{t("open")} →</span>
      </Link>
      {bfUp && (
        <p className="from-video-more">
          <Link href="/black-friday" onClick={off}>{t("bf")}</Link>
        </p>
      )}
      <p className="from-video-hint">{t("hint")}</p>
    </aside>
  );
}
