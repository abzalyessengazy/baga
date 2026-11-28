"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { BLACK_FRIDAY, salePhase, type SalePhase } from "@baga/core";
import { Link } from "@/i18n/navigation";

type Counts = { real: number; pricier: number; checked: number } | null;
const b = (c: React.ReactNode) => <b>{c}</b>;

/**
 * A strip on the home page while the Black Friday check is up (until BLACK_FRIDAY.showUntil, Almaty date). From the
 * first sale day it carries the page's own counts (the owner, 29 Nov: «not obvious on the main page»): real discounts,
 * prices that went up, out of how many store prices checked; from /api/bf, cached for an hour.
 */
export function BlackFridayBanner() {
  const t = useTranslations("bf");
  const [phase, setPhase] = useState<SalePhase | null>(null);
  const [counts, setCounts] = useState<Counts>(null);
  useEffect(() => {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Almaty" }).format(new Date());
    const p = salePhase(today);
    setPhase(p);
    if (p && p !== "before") fetch("/api/bf").then((r) => (r.ok ? r.json() : null)).then((c: Counts) => setCounts(c && c.checked ? c : null)).catch(() => {});
  }, []);
  if (!phase) return null;
  const dates = { start: BLACK_FRIDAY.start.slice(8, 10), end: BLACK_FRIDAY.end.slice(8, 10) };
  return (
    <div className="wrap bf-banner-wrap">
      <Link href="/black-friday" className="bf-banner">
        <span className="bf-banner-body">
          <span className="bf-banner-row">
            <span className="bf-banner-tag">{t("bannerTag")}</span>
            <span className="bf-banner-text">{t(phase === "before" ? "bannerBefore" : phase === "during" ? "bannerDuring" : "bannerAfter", dates)}</span>
          </span>
          {counts && (
            <span className="bf-banner-stats">
              <span className="is-real">↓ {t.rich("bannerReal", { count: counts.real, b })}</span>
              <span className="is-up">↑ {t.rich("bannerPricier", { count: counts.pricier, b })}</span>
              <span className="is-of">{t("bannerChecked", { count: counts.checked })}</span>
            </span>
          )}
        </span>
        <span className="bf-banner-go" aria-hidden>→</span>
      </Link>
    </div>
  );
}
