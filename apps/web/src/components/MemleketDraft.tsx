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
      requestAnimationFrame(() => document.getElementById("mlk-detail-title")?.closest("article")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  };

  return (
    <main className="wrap mlk">
      <header className="mlk-hero">
        <div className="mlk-hero-top">
          <span className="mlk-eyebrow">{t("eyebrow")}</span>
          <span className="mlk-badge">{t("badge")}</span>
        </div>
        <h1 className="mlk-title">{t("title")}</h1>
        <p className="mlk-lead">{t("lead")}</p>
        <p className="mlk-sample">{t("sampleNote")}</p>
        <dl className="mlk-stats">
          <div><dt>{t("stats.new")}</dt><dd>{MK_STATS.new.toLocaleString("ru-RU").replace(/ /g, " ")}</dd></div>
          <div><dt>{t("stats.fit")}</dt><dd>{MK_STATS.fit}</dd></div>
          <div><dt>{t("stats.sum")}</dt><dd>{f(MK_STATS.sum)}</dd></div>
          <div><dt>{t("stats.soon")}</dt><dd className="is-hot">{MK_STATS.soon}</dd></div>
        </dl>
      </header>

      <section className="mlk-board" aria-labelledby="mlk-list-title">
        <div className="mlk-list">
          <div className="mlk-list-head">
            <h2 id="mlk-list-title">{t("listTitle")}</h2>
            <p className="mlk-hint">{t("listHint")}</p>
          </div>
          <label className="mlk-search">
            <span className="sr-only">{t("searchLabel")}</span>
            <input id="mlk-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} />
          </label>
          <div className="mlk-cats" role="group" aria-label={t("listTitle")}>
            {CATS.map((c) => (
              <button key={c} type="button" className="mlk-cat" aria-pressed={cat === c} onClick={() => setCat(c)}>{t(`cats.${c}`)}</button>
            ))}
          </div>
          {lots.length === 0 ? <p className="mlk-empty">{t("empty")}</p> : (
            <ul className="mlk-lots">
              {lots.map((l) => (
                <li key={l.id}>
                  <button type="button" className="mlk-lot" aria-pressed={lot?.id === l.id} onClick={() => pick(l.id)}>
                    <span className="mlk-lot-top">
                      <span className="mlk-lot-no">{t("lotNo", { no: l.no })}</span>
                      <span className="mlk-match" style={{ ["--m" as string]: `${l.match}%` }}>{t("match", { pct: l.match })}</span>
                    </span>
                    <span className="mlk-lot-title">{t(`lots.${l.id}.title`)}</span>
                    <span className="mlk-lot-meta">{t(`lots.${l.id}.customer`)} · {t(`regions.${l.region}`)}</span>
                    <span className="mlk-lot-foot">
                      <span className="mlk-lot-budget">{f(l.budget)}</span>
                      <span className="mlk-lot-deadline">{t("deadline", { date: dayMonth(l.deadline, td) })}</span>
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

      <section className="mlk-side-by-side">
        <form className="mlk-card mlk-alerts" onSubmit={(e) => { e.preventDefault(); setSaved(true); }} aria-labelledby="mlk-alerts-title">
          <h2 id="mlk-alerts-title">{t("alertsTitle")}</h2>
          <p className="mlk-text">{t("alertsText")}</p>
          <div className="field"><label htmlFor="mlk-kw">{t("kw")}</label><input id="mlk-kw" placeholder={t("kwPlaceholder")} /></div>
          <div className="mlk-row">
            <div className="field">
              <label htmlFor="mlk-region">{t("region")}</label>
              <select id="mlk-region" defaultValue="">
                <option value="">{t("regionAny")}</option>
                {(["almaty", "astana", "shymkent", "karaganda"] as const).map((r) => <option key={r} value={r}>{t(`regions.${r}`)}</option>)}
              </select>
            </div>
            <div className="field"><label htmlFor="mlk-min">{t("minBudget")}</label><input id="mlk-min" inputMode="numeric" placeholder="1 000 000" /></div>
          </div>
          <button type="submit" className="btn btn-stamp">{t("save")}</button>
          {saved && <p className="mlk-note" role="status">{t("saved")}</p>}
        </form>

        <div className="mlk-card mlk-news">
          <h2>{t("newsTitle")}</h2>
          <ul>
            {(["n1", "n2", "n3"] as const).map((n) => (
              <li key={n}><span className="mlk-when">{t(`news.${n}.when`)}</span><span>{t(`news.${n}.text`)}</span></li>
            ))}
          </ul>
        </div>
      </section>

      <section className="mlk-features" aria-labelledby="mlk-features-title">
        <h2 id="mlk-features-title">{t("featuresTitle")}</h2>
        <ul>
          {(["f1", "f2", "f3", "f4", "f5", "f6"] as const).map((k) => (
            <li key={k}><strong>{t(`features.${k}.t`)}</strong><span>{t(`features.${k}.d`)}</span></li>
          ))}
        </ul>
        <h3>{t("sourcesTitle")}</h3>
        <p className="mlk-text">{t("sources")}</p>
        <Link href="/" className="mlk-back">{t("back")}</Link>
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
    <article className="mlk-detail" aria-labelledby="mlk-detail-title">
      <div className="mlk-detail-head">
        <span className="mlk-lot-no">{t("lotNo", { no: lot.no })} · {t(`methods.${lot.method}`)}</span>
        <h2 id="mlk-detail-title">{t(`${p}.title`)}</h2>
        <p className="mlk-lot-meta">{t(`${p}.customer`)} · {t(`regions.${lot.region}`)} · {t("deadline", { date: dayMonth(lot.deadline, td) })}</p>
        <div className="mlk-detail-figures">
          <span><small>{t("budget")}</small>{f(lot.budget)}</span>
          <span><small>{t("qty", { qty: lot.qty, unit })}</small>{t("perUnit", { price: f(perUnit), unit })}</span>
        </div>
      </div>

      <section className="mlk-block">
        <h3>{t("summaryTitle")} <span className="mlk-ai">{t("ai")}</span></h3>
        <p>{t(`${p}.summary`)}</p>
      </section>

      <div className="mlk-two">
        <section className="mlk-block">
          <h3>{t("reqTitle")}</h3>
          <ul className="mlk-checks">
            {Array.from({ length: lot.reqs }, (_, i) => <li key={i}>{t(`${p}.req${i + 1}`)}</li>)}
          </ul>
        </section>
        <section className="mlk-block mlk-risks">
          <h3>{t("riskTitle")}</h3>
          <ul>
            {Array.from({ length: lot.risks }, (_, i) => <li key={i}>{t(`${p}.risk${i + 1}`)}</li>)}
          </ul>
        </section>
      </div>

      <section className="mlk-block">
        <h3>{t("priceTitle")}</h3>
        <div className="mlk-bars" aria-hidden>
          <div className="mlk-bar"><span className="mlk-bar-label">{t("budgetUnit")}</span><span className="mlk-bar-track"><span className="mlk-bar-fill is-budget" style={{ width: "100%" }} /></span><span className="mlk-bar-val">{f(perUnit)}</span></div>
          <div className="mlk-bar"><span className="mlk-bar-label">{t("marketUnit")}</span><span className="mlk-bar-track"><span className="mlk-bar-fill is-market" style={{ width: `${marketShare}%` }} /></span><span className="mlk-bar-val">{f(market)}</span></div>
        </div>
        <p className="mlk-text">{room > 0 ? t("roomText", { sum: f(room), pct: roomPct }) : null} {t("history", { pct: lot.historyDrop })}</p>
      </section>

      <section className="mlk-block">
        <h3>{t("suggestTitle")}</h3>
        <p className="mlk-hint">{t("suggestHint")}</p>
        <ul className="mlk-suggest">
          {lot.suggestions.map((s, i) => (
            <li key={i}>
              <span className={`mlk-store is-${s.store}`}>{STORE_NAME[s.store]}</span>
              <span className="mlk-suggest-name">{t(`${p}.${s.key}`)}</span>
              <span className="mlk-suggest-price">{f(s.price)}</span>
              <span className={`mlk-fit${s.unmet ? " is-check" : ""}`}>{s.unmet ? `${t("check")}: ${t(`${p}.req${s.unmet}`)}` : `✓ ${t("fits")}`}</span>
            </li>
          ))}
        </ul>
      </section>

      <div className="mlk-actions">
        <button type="button" className="btn btn-stamp" aria-pressed={following} onClick={onFollow}>{following ? t("following") : t("follow")}</button>
        <button type="button" className="btn btn-ghost" onClick={onSoon}>{t("draftBid")}</button>
        <button type="button" className="btn btn-ghost" onClick={onSoon}>{t("ask")}</button>
      </div>
      {note && <p className="mlk-note" role="status">{note}</p>}
    </article>
  );
}
