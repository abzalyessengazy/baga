"use client";
import { formatCount, SULPAK_PAUSED_UNTIL } from "@baga/core";
import { CountChip } from "@/components/SellerChips";
import { motion, useInView, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { Market } from "@baga/db";
import { Link } from "@/i18n/navigation";
import { cachedMarket, loadMarket } from "@/lib/market";
import { Wordmark } from "./Wordmark";
import { StatIcon } from "./StatIcon";
import { PickSlider } from "./PickSlider";
import { CountUp } from "./Motion";

const count = (n: number) => formatCount(n);
/** Sulpak is listed only while we check it (paused after its 403/429, the owner, 20 Nov). */
const sulpakOn = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Almaty" }).format(new Date()) >= SULPAK_PAUSED_UNTIL;
/**
 * «2,3 млн ₸» (one decimal, comma), «509 тыс ₸» / «509 мың ₸» from a thousand (the owner, 2 Dec 2026: «509 989» was too
 * long), with the unit set small so it fits its column. Rounded down, so a tile never says more than was counted.
 */
const millions = (n: number, mln: string, thousand: string) => n >= 1_000_000
  ? <>{(Math.floor(n / 100_000) / 10).toFixed(1).replace(".", ",").replace(",0", "")}<small className="mk-unit"> {mln}</small></>
  : n >= 1_000
    ? <>{formatCount(Math.floor(n / 1_000))}<small className="mk-unit"> {thousand}</small></>
    : <>{formatCount(n)}<small className="mk-unit"> ₸</small></>;
// Printer feed: the paper advances in small steps, like a thermal printer.
const printerEase = (t: number) => Math.round(t * 28) / 28;

/**
 * The home page receipt "Kaspi today" (DECISIONS.md, 2026-11-03 "Market today instead of the sample receipt"):
 * real numbers from the latest collector run, printed where the sample receipt used to be. Nothing until the
 * numbers arrive; without any (no database, or before the first run) a short receipt says so.
 */
export function MarketReceipt() {
  const t = useTranslations("market");
  const reduce = useReducedMotion();
  // Back from a product page the numbers are already here: drawn at once, without printing again.
  const [m, setM] = useState<Market | null | undefined>(cachedMarket);
  const [still] = useState(() => cachedMarket() !== undefined);
  // On a phone the receipt sits under the form: print it when it comes into view, not unseen.
  const ref = useRef<HTMLDivElement>(null);
  const seen = useInView(ref, { once: true, amount: 0.15 });
  useEffect(() => {
    let live = true;
    loadMarket().then((x) => { if (live) setM(x); });
    return () => { live = false; };
  }, []);
  // The same outer element before and after loading, so useInView keeps watching it.
  if (m === undefined) return <div className="printer market-printer" ref={ref} aria-hidden><div className="printer-slot" /><div className="market-wait" /></div>;
  const has = !!m && m.catalog.products > 0;
  return (
    <div className="printer market-printer" ref={ref}>
      <div className="printer-slot" aria-hidden />
      <div className="printer-mouth">
        <motion.div initial={reduce || still ? false : { y: "-101%" }} animate={seen || reduce ? { y: 0 } : {}} transition={{ duration: 1.6, ease: printerEase }}>
          <section className="receipt market" aria-label={t("title")}>
            <div className="market-head">
              <span className="market-brand"><Wordmark /></span>
              <span className="market-day">{t("head")}</span>
            </div>
            <hr className="rule" />
            {!has && <p className="market-empty">{t("empty")}</p>}
            {has && (
              <>
                {/* The whole catalog, then the latest complete day in one line (docs/STATS.md). Numbers with one- or
                    two-word labels only: the method lives on /explore and /shops, not here. */}
                {/* What people use BAĞA for first (the owner, 15 Nov), then the catalog in one small line (docs/STATS.md). */}
                <dl className="mk-stats">
                  <div><dt><StatIcon name="people" />{t("valPeople")}</dt><dd><CountUp value={m!.people} format={count} duration={1.2} /></dd></div>
                  <div><dt><StatIcon name="eye" />{t("valWatched")}</dt><dd><CountUp value={m!.watched?.products ?? 0} format={count} duration={1.2} /></dd></div>
                  <div><dt><StatIcon name="down" />{t("valWant")}</dt><dd>{millions(m!.watched?.want ?? 0, t("mln"), t("thousand"))}</dd></div>
                  {/* What alerts already caught (the owner, 20 Nov): drops to people's own price, never shrinks when a tracking ends. */}
                  <div><dt><StatIcon name="check" />{t("valCaught")}</dt><dd className="is-caught">{millions(m!.caught?.amount ?? 0, t("mln"), t("thousand"))}</dd></div>
                </dl>
                {/* «Ваша цена есть на Halyk Market / Technodom / Sulpak» told so far (the owner, 2 Dec 2026; docs/STATS.md), shown from the first one. */}
                {(m!.storeCaught?.count ?? 0) > 0 && (
                  <p className="mk-caught-stores">{t.rich("caughtStores", { n: m!.storeCaught!.count, sum: `${count(m!.storeCaught!.amount)} ₸`, b: (c) => <b>{c}</b> })}</p>
                )}
                {/* Everything else as short receipt rows, a word on the left, the numbers on the right (the owner, 2 Dec
                    2026: «use short words, use the space efficiently»). Rules: docs/STATS.md. */}
                <dl className="mk-rows">
                  <div>
                    <dt>{t("rowCatalog")}</dt>
                    <dd>{t("rowCatalogValue", { products: m!.catalog.products, alerts: m!.catalog.alertsSent ?? 0, productsText: count(m!.catalog.products), alertsText: count(m!.catalog.alertsSent ?? 0) })}</dd>
                  </div>
                  {/* The other stores (the owner, 15 Nov): their name chips, never their logos (CLAUDE.md design). */}
                  <div>
                    <dt>{t("rowCompare")}</dt>
                    <dd className="mk-chips"><span className="store-chip is-halyk">Halyk Market</span><span className="store-chip is-technodom">Technodom</span>{sulpakOn() && <span className="store-chip is-sulpak">Sulpak</span>}</dd>
                  </div>
                  {/* Every product's latest check against the one before it (Rule L). */}
                  {m!.latest?.compared ? (
                    <div>
                      <dt>{t("rowPrices")}</dt>
                      <dd>
                        <span className="mk-pair"><b className="is-down">↓ {count(m!.latest.down)}</b> {t("dayDown")}</span>
                        <span className="mk-pair"><b className="is-up">↑ {count(m!.latest.up)}</b> {t("dayUp")}</span>
                      </dd>
                    </div>
                  ) : null}
                  {/* Shops by Kaspi's rating, the seller table's chips (packages/core/src/sellers.ts); the words are on /shops. */}
                  {m!.shops && m!.catalog.sellers > 0 && (
                    <div>
                      <dt>{t("shopsTitle")}</dt>
                      <dd>
                        <Link href="/shops" className="mk-shops" aria-label={t("shopsAll")}>
                          <CountChip kind="high" n={m!.shops.high} label={t("shopsHigh")} />
                          <CountChip kind="mixed" n={m!.shops.mixed + m!.shops.low} label={t("shopsMixed")} />
                          <CountChip kind="few" n={m!.shops.few + m!.shops.none} label={t("shopsUnknown")} />
                          <span className="mk-go" aria-hidden>→</span>
                        </Link>
                      </dd>
                    </div>
                  )}
                </dl>
              </>
            )}
            {has && <PickSlider picks={m!.picks ?? (m!.pick ? [m!.pick] : [])} />}
          </section>
        </motion.div>
      </div>
    </div>
  );
}
