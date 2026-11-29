"use client";
import { useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatTenge } from "@baga/core";
import { Link } from "@/i18n/navigation";
import { dayMonth, type DatesT } from "@/lib/dayMonth";
import { MK_LOTS, MK_STATS, type MkCategory, type MkLot, type MkStore } from "@/lib/memleketSample";

/** Store names are brands, shown as-is (CLAUDE.md rule 1). */
const STORE_NAME: Record<MkStore, string> = { kaspi: "Kaspi", technodom: "Technodom", sulpak: "Sulpak", halyk: "Halyk Market" };
const CATS: ("all" | MkCategory)[] = ["all", "it", "office", "furniture", "medical"];

/**
 * BAĞA Memleket draft (the owner, 29 Nov 2026): a clickable prototype of a service for suppliers in Kazakhstan's
 * public procurement. Everything on it is sample data from lib/memleketSample.ts, stamped «образец»; it reads nothing
 * from goszakup.gov.kz, Kaspi or the database, and its buttons send nothing.
 */
export function MemleketDraft() {
  const t = useTranslations("memleket");
  const td = useTranslations("dates") as unknown as DatesT;
  const locale = useLocale() as "ru" | "kk";
  const f = (n: number) => formatTenge(n, locale);
  const [cat, setCat] = useState<"all" | MkCategory>("all");
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<MkLot["id"]>("l1");
  const [followed, setFollowed] = useState<Set<string>>(new Set());
  const [note, setNote] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const lots = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return MK_LOTS
      .filter((l) => cat === "all" || l.category === cat)
      .filter((l) => !needle || [t(`lots.${l.id}.title`), t(`lots.${l.id}.summary`), t(`lots.${l.id}.customer`)].some((s) => s.toLowerCase().includes(needle)))
      .sort((a, b) => b.match - a.match);
  }, [cat, q, t]);
  const lot = lots.find((l) => l.id === openId) ?? lots[0] ?? null;
  // On a phone the lot's card is below the list: bring it into view once picked.
  const pick = (id: MkLot["id"]) => {
    setOpenId(id);
    if (window.matchMedia("(max-width: 900px)").matches) {
      requestAnimationFrame(() => document.getElementById("mk-detail-title")?.closest("article")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  };

  return (
    <main className="wrap mk">
      <header className="mk-hero">
        <div className="mk-hero-top">
          <span className="mk-eyebrow">{t("eyebrow")}</span>
          <span className="mk-badge">{t("badge")}</span>
        </div>
        <h1 className="mk-title">{t("title")}</h1>
        <p className="mk-lead">{t("lead")}</p>
        <p className="mk-sample">{t("sampleNote")}</p>
        <dl className="mk-stats">
          <div><dt>{t("stats.new")}</dt><dd>{MK_STATS.new.toLocaleString("ru-RU").replace(/ /g, " ")}</dd></div>
          <div><dt>{t("stats.fit")}</dt><dd>{MK_STATS.fit}</dd></div>
          <div><dt>{t("stats.sum")}</dt><dd>{f(MK_STATS.sum)}</dd></div>
          <div><dt>{t("stats.soon")}</dt><dd className="is-hot">{MK_STATS.soon}</dd></div>
        </dl>
      </header>

      <section className="mk-board" aria-labelledby="mk-list-title">
        <div className="mk-list">
          <div className="mk-list-head">
            <h2 id="mk-list-title">{t("listTitle")}</h2>
            <p className="mk-hint">{t("listHint")}</p>
          </div>
          <label className="mk-search">
            <span className="sr-only">{t("searchLabel")}</span>
            <input id="mk-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} />
          </label>
          <div className="mk-cats" role="group" aria-label={t("listTitle")}>
            {CATS.map((c) => (
              <button key={c} type="button" className="mk-cat" aria-pressed={cat === c} onClick={() => setCat(c)}>{t(`cats.${c}`)}</button>
            ))}
          </div>
          {lots.length === 0 ? <p className="mk-empty">{t("empty")}</p> : (
            <ul className="mk-lots">
              {lots.map((l) => (
                <li key={l.id}>
                  <button type="button" className="mk-lot" aria-pressed={lot?.id === l.id} onClick={() => pick(l.id)}>
                    <span className="mk-lot-top">
                      <span className="mk-lot-no">{t("lotNo", { no: l.no })}</span>
                      <span className="mk-match" style={{ ["--m" as string]: `${l.match}%` }}>{t("match", { pct: l.match })}</span>
                    </span>
                    <span className="mk-lot-title">{t(`lots.${l.id}.title`)}</span>
                    <span className="mk-lot-meta">{t(`lots.${l.id}.customer`)} · {t(`regions.${l.region}`)}</span>
                    <span className="mk-lot-foot">
                      <span className="mk-lot-budget">{f(l.budget)}</span>
                      <span className="mk-lot-deadline">{t("deadline", { date: dayMonth(l.deadline, td) })}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {lot && <LotDetail key={lot.id} lot={lot} f={f} following={followed.has(lot.id)}
          onFollow={() => setFollowed((s) => { const n = new Set(s); if (n.has(lot.id)) n.delete(lot.id); else n.add(lot.id); return n; })}
          onSoon={() => setNote(t("soonNote"))} note={note} />}
      </section>

      <section className="mk-side-by-side">
        <form className="mk-card mk-alerts" onSubmit={(e) => { e.preventDefault(); setSaved(true); }} aria-labelledby="mk-alerts-title">
          <h2 id="mk-alerts-title">{t("alertsTitle")}</h2>
          <p className="mk-text">{t("alertsText")}</p>
          <div className="field"><label htmlFor="mk-kw">{t("kw")}</label><input id="mk-kw" placeholder={t("kwPlaceholder")} /></div>
          <div className="mk-row">
            <div className="field">
              <label htmlFor="mk-region">{t("region")}</label>
              <select id="mk-region" defaultValue="">
                <option value="">{t("regionAny")}</option>
                {(["almaty", "astana", "shymkent", "karaganda"] as const).map((r) => <option key={r} value={r}>{t(`regions.${r}`)}</option>)}
              </select>
            </div>
            <div className="field"><label htmlFor="mk-min">{t("minBudget")}</label><input id="mk-min" inputMode="numeric" placeholder="1 000 000" /></div>
          </div>
          <button type="submit" className="btn btn-stamp">{t("save")}</button>
          {saved && <p className="mk-note" role="status">{t("saved")}</p>}
        </form>

        <div className="mk-card mk-news">
          <h2>{t("newsTitle")}</h2>
          <ul>
            {(["n1", "n2", "n3"] as const).map((n) => (
              <li key={n}><span className="mk-when">{t(`news.${n}.when`)}</span><span>{t(`news.${n}.text`)}</span></li>
            ))}
          </ul>
        </div>
      </section>

      <section className="mk-features" aria-labelledby="mk-features-title">
        <h2 id="mk-features-title">{t("featuresTitle")}</h2>
        <ul>
          {(["f1", "f2", "f3", "f4", "f5", "f6"] as const).map((k) => (
            <li key={k}><strong>{t(`features.${k}.t`)}</strong><span>{t(`features.${k}.d`)}</span></li>
          ))}
        </ul>
        <h3>{t("sourcesTitle")}</h3>
        <p className="mk-text">{t("sources")}</p>
        <Link href="/" className="mk-back">{t("back")}</Link>
      </section>
    </main>
  );
}

function LotDetail({ lot, f, following, onFollow, onSoon, note }: {
  lot: MkLot; f: (n: number) => string; following: boolean; onFollow: () => void; onSoon: () => void; note: string | null;
}) {
  const t = useTranslations("memleket");
  const td = useTranslations("dates") as unknown as DatesT;
  const p = `lots.${lot.id}`;
  const unit = t(`units.${lot.unit}`);
  const perUnit = Math.round(lot.budget / lot.qty);
  const fitting = lot.suggestions.filter((s) => s.unmet === 0);
  const market = Math.min(...fitting.map((s) => s.price));
  const room = perUnit - market;
  const roomPct = Math.round((room / perUnit) * 100);
  // The bar: budget per unit is the full width; the market's low price is a share of it.
  const marketShare = Math.max(4, Math.min(100, Math.round((market / perUnit) * 100)));

  return (
    <article className="mk-detail" aria-labelledby="mk-detail-title">
      <div className="mk-detail-head">
        <span className="mk-lot-no">{t("lotNo", { no: lot.no })} · {t(`methods.${lot.method}`)}</span>
        <h2 id="mk-detail-title">{t(`${p}.title`)}</h2>
        <p className="mk-lot-meta">{t(`${p}.customer`)} · {t(`regions.${lot.region}`)} · {t("deadline", { date: dayMonth(lot.deadline, td) })}</p>
        <div className="mk-detail-figures">
          <span><small>{t("budget")}</small>{f(lot.budget)}</span>
          <span><small>{t("qty", { qty: lot.qty, unit })}</small>{t("perUnit", { price: f(perUnit), unit })}</span>
        </div>
      </div>

      <section className="mk-block">
        <h3>{t("summaryTitle")} <span className="mk-ai">{t("ai")}</span></h3>
        <p>{t(`${p}.summary`)}</p>
      </section>

      <div className="mk-two">
        <section className="mk-block">
          <h3>{t("reqTitle")}</h3>
          <ul className="mk-checks">
            {Array.from({ length: lot.reqs }, (_, i) => <li key={i}>{t(`${p}.req${i + 1}`)}</li>)}
          </ul>
        </section>
        <section className="mk-block mk-risks">
          <h3>{t("riskTitle")}</h3>
          <ul>
            {Array.from({ length: lot.risks }, (_, i) => <li key={i}>{t(`${p}.risk${i + 1}`)}</li>)}
          </ul>
        </section>
      </div>

      <section className="mk-block">
        <h3>{t("priceTitle")}</h3>
        <div className="mk-bars" aria-hidden>
          <div className="mk-bar"><span className="mk-bar-label">{t("budgetUnit")}</span><span className="mk-bar-track"><span className="mk-bar-fill is-budget" style={{ width: "100%" }} /></span><span className="mk-bar-val">{f(perUnit)}</span></div>
          <div className="mk-bar"><span className="mk-bar-label">{t("marketUnit")}</span><span className="mk-bar-track"><span className="mk-bar-fill is-market" style={{ width: `${marketShare}%` }} /></span><span className="mk-bar-val">{f(market)}</span></div>
        </div>
        <p className="mk-text">{room > 0 ? t("roomText", { sum: f(room), pct: roomPct }) : null} {t("history", { pct: lot.historyDrop })}</p>
      </section>

      <section className="mk-block">
        <h3>{t("suggestTitle")}</h3>
        <p className="mk-hint">{t("suggestHint")}</p>
        <ul className="mk-suggest">
          {lot.suggestions.map((s, i) => (
            <li key={i}>
              <span className={`mk-store is-${s.store}`}>{STORE_NAME[s.store]}</span>
              <span className="mk-suggest-name">{t(`${p}.${s.key}`)}</span>
              <span className="mk-suggest-price">{f(s.price)}</span>
              <span className={`mk-fit${s.unmet ? " is-check" : ""}`}>{s.unmet ? `${t("check")}: ${t(`${p}.req${s.unmet}`)}` : `✓ ${t("fits")}`}</span>
            </li>
          ))}
        </ul>
      </section>

      <div className="mk-actions">
        <button type="button" className="btn btn-stamp" aria-pressed={following} onClick={onFollow}>{following ? t("following") : t("follow")}</button>
        <button type="button" className="btn btn-ghost" onClick={onSoon}>{t("draftBid")}</button>
        <button type="button" className="btn btn-ghost" onClick={onSoon}>{t("ask")}</button>
      </div>
      {note && <p className="mk-note" role="status">{note}</p>}
    </article>
  );
}
