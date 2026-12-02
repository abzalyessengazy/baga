"use client";
import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useLocale, useTranslations } from "next-intl";
import { DROP_PRESETS, formatTenge, minTarget, targetForDrop, targetTooLow } from "@baga/core";
import { Link } from "@/i18n/navigation";
import { TearCoupon } from "./TearCoupon";
import { ConsentNote } from "./ConsentNote";
import { EmailConnect, type EmailInitial } from "./EmailConnect";
import { PushConnect } from "./PushConnect";
import { track as trackStep } from "@/lib/analytics";
import { dayMonth, type DatesT } from "@/lib/dayMonth";
import { BoardNudge } from "./BoardNudge";
import { OPEN_EVENT, STATE_EVENT } from "@/lib/trackCta";

export interface TrackInitial {
  /** dropPct: a percentage target waiting for the product's first price (migration 0010). */
  target: number | null; dropPct: number | null; linked: boolean; telegramUrl: string | null; botReady: boolean;
  email: EmailInitial; emailReady: boolean;
  /** Migration 0038: a browser of this visitor shows BAĞA's notifications. */
  push?: boolean;
}

/**
 * Tear the coupon off the receipt to set your price: one tap on a drop range (5–10%, 10–25%, 25% or more) or
 * your own number. Tracking starts at once, before registration exists; alerts go to Telegram and/or a confirmed
 * email address (DECISIONS.md, 2026-11-02). `current` is null while the product waits for its first price: a
 * range is then saved as a percentage and becomes a price with the first one (DECISIONS.md, 2026-11-03).
 * `related` (similar products others track) appears once a price is set.
 */
export function TrackPanel({ productId, shortLink, current, initial, related, recentLow = null, storeLow = null }: {
  productId: string; current: number | null; initial: TrackInitial;
  /** A price this product really had in the last 60 days (audit 29 Nov 2026): offered first, and the coupon's price. */
  recentLow?: { price: number; day: string } | null;
  /** The cheapest exactly matched store price on the page: when it meets the visitor's price, the connect step says so. */
  storeLow?: { name: string; price: number } | null;
  /** On a short link's waiting page: the tracking waits on the link until the collector resolves it. */
  shortLink?: string;
  related?: React.ReactNode;
}) {
  const t = useTranslations("track");
  const tr = useTranslations("receipt");
  const tp = useTranslations("push");
  const locale = useLocale() as "ru" | "kk";
  const id = useId();
  const reduce = useReducedMotion();
  const f = (n: number) => formatTenge(n, locale);
  // Without a price yet, every range is offered and saved as a percentage (target null).
  const presets = DROP_PRESETS
    .map((p) => ({ ...p, target: current === null ? null : targetForDrop(current, p.from) }))
    .filter((p) => current === null || p.target !== null);
  type Saved = { price: number | null; pct: number | null };
  const [tracked, setTracked] = useState<Saved | null>(
    initial.target !== null || initial.dropPct !== null ? { price: initial.target, pct: initial.dropPct } : null);
  const [just, setJust] = useState(false); // set in this visit: play the stamp and show the related products
  const [tg, setTg] = useState({ linked: initial.linked, url: initial.telegramUrl });
  // Alerts need somewhere to go: until Telegram or a confirmed address is connected, the coupon says so loudly.
  const [mail, setMailState] = useState<"form" | "sent" | "confirmed">(initial.email.address ? (initial.email.confirmed ? "confirmed" : "sent") : "form");
  // The email form is shown in the sheet or in the card, never both: its address is kept here so moving between them
  // keeps «письмо отправлено».
  const [mailInitial, setMailInitial] = useState(initial.email);
  const setMail = (s: "form" | "sent" | "confirmed", address?: string) => {
    setMailState(s);
    setMailInitial(s === "form" ? { address: null, confirmed: false } : { address: address ?? mailInitial.address, confirmed: s === "confirmed" });
  };
  const [waitTg, setWaitTg] = useState(false); // the Telegram button was tapped: watch for the link
  const tapTg = () => { setWaitTg(true); trackStep("channel_tap", { externalId: productId, detail: sheet ? "telegram_sheet" : "telegram" }); };
  // Without Telegram or a confirmed address a tracking can never write (16 Nov: 5 of 15 trackers connected one). Right
  // after the price is set, the next step is brought into view; the leaderboard nudge and similar products wait for it.
  const channelRef = useRef<HTMLDivElement>(null);
  const [pushOn, setPushOn] = useState(!!initial.push);
  const reached = tg.linked || mail === "confirmed" || pushOn;
  // Stricter connect step (the owner, 29 Nov 2026: 8 people tracked prices nobody could tell them about): right after a
  // price is set by someone with no channel, the next step opens as a sheet over the page, not a card further down. It
  // closes by itself once a channel works; «Не сейчас» (or Esc) puts it aside and the card stays on the coupon.
  const [sheet, setSheet] = useState(false);
  // Telegram is the main way (30 Nov: 33 of 35 connections in 30 days); email and the browser fold behind a link.
  const [others, setOthers] = useState(false);
  const sheetRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = sheetRef.current;
    if (!d) return;
    if (sheet && !reached && !d.open) d.showModal?.();
    if ((!sheet || reached) && d.open) d.close();
  }, [sheet, reached]);
  useEffect(() => {
    if (!just || reached || sheet) return;
    const id = setTimeout(() => channelRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" }), 650);
    return () => clearTimeout(id);
    // Once, when the price was just set, or when the sheet was put aside.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [just, sheet]);
  // Funnel steps (lib/analytics.ts): this page, and a channel connected during this visit.
  useEffect(() => { trackStep("product_view", { externalId: productId }); }, [productId]);
  const [reachedAtStart] = useState(reached);
  useEffect(() => {
    if (reached && !reachedAtStart) trackStep("channel", { externalId: productId, detail: tg.linked ? "telegram" : pushOn ? "push" : "email" });
  }, [reached, reachedAtStart, productId, tg.linked, pushOn]);
  useEffect(() => {
    if (tracked === null || reached) return;
    const check = () => fetch("/api/my/channels").then((r) => (r.ok ? r.json() : null))
      .then((c: { telegram?: boolean; email?: boolean; push?: boolean } | null) => {
        if (c?.telegram) setTg((s) => ({ ...s, linked: true }));
        if (c?.push) setPushOn(true);
        if (c?.email) setMail("confirmed");
      }).catch(() => {});
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", check);
    const timer = waitTg ? setInterval(check, 4000) : null;
    const stop = waitTg ? setTimeout(() => setWaitTg(false), 5 * 60_000) : null;
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", check);
      if (timer) clearInterval(timer);
      if (stop) clearTimeout(stop);
    };
  }, [tracked, reached, waitTg]);
  // A product still waiting for its first price has nothing to tear off: show the form at once, so the visitor
  // sees straight away that they can set a price and get the first one sent to them.
  const [open, setOpen] = useState(current === null);
  const [custom, setCustom] = useState(initial.target !== null && !presets.some((p) => p.target === initial.target) && initial.target !== recentLow?.price);
  const td = useTranslations("dates") as unknown as DatesT; // browsers often have no Kazakh month names
  const lowDay = recentLow ? dayMonth(recentLow.day, td) : null;
  const [target, setTarget] = useState(String(initial.target ?? ""));
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null); // the button being saved
  const panel = useRef<HTMLDivElement>(null);
  // TrackJump and TrackBar (lib/trackCta.ts): say whether this visitor tracks the product, and open the ranges on request.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(STATE_EVENT, { detail: { tracking: tracked !== null } }));
  }, [tracked]);
  useEffect(() => {
    const on = () => {
      panel.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
      setTimeout(() => setOpen(true), reduce ? 0 : 450);
    };
    window.addEventListener(OPEN_EVENT, on);
    return () => window.removeEventListener(OPEN_EVENT, on);
  }, [reduce]);

  async function track(want: { price: number } | { dropPct: number }, key: string) {
    if ("price" in want && (!want.price || (current !== null && want.price >= current))) return setMsg(t("invalidTarget"));
    if ("price" in want && current !== null && targetTooLow(current, want.price)) return setMsg(t("tooLowTarget", { min: f(minTarget(current)) }));
    setBusy(key);
    setMsg(null);
    const body = { ...(shortLink ? { shortLink } : { productId }), ...("price" in want ? { target: want.price } : { dropPct: want.dropPct }), locale };
    const res = await fetch("/api/track", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as { code?: string; target?: number | null; dropPct?: number | null; linked?: boolean; telegramUrl?: string | null } | null;
    setBusy(null);
    if (data?.code === "tracking") {
      trackStep("track", { externalId: productId, detail: "price" in want ? "price" : "drop" });
      setTracked({ price: data.target ?? null, pct: data.dropPct ?? null });
      setJust(true);
      setOpen(false);
      setTg({ linked: !!data.linked, url: data.telegramUrl ?? null });
      if (!reached && !data.linked) setSheet(true);
    } else setMsg(data?.code === "target_too_low" && current !== null ? t("tooLowTarget", { min: f(minTarget(current)) })
      : data?.code === "limit" ? t("limit") : data?.code === "rate_limited" ? t("tooMany") : t("notReady"));
  }

  const swap = reduce
    ? { initial: false as const, animate: { opacity: 1 }, exit: { opacity: 0, transition: { duration: 0 } } }
    : { initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -8 }, transition: { duration: 0.22, ease: "easeOut" as const } };

  const form = (
    <motion.form key="form" className="track-card" onSubmit={(e) => { e.preventDefault(); track({ price: Number(target.replace(/\D/g, "")) }, "custom"); }} noValidate {...swap}>
      {/* Step 1 of 2, then «Шаг 2 из 2: куда прислать уведомление?» (the owner, 2 Dec 2026). */}
      <h2>{t("stepOne")}</h2>
      {current === null && <p className="note" style={{ margin: "0 0 12px" }}>{t("queuedFormNote")}</p>}
      {presets.length > 0 && (
        <>
          <p className="preset-label" id={`${id}-p`}>{t("presetsLabel")}</p>
          <div className="presets" role="group" aria-labelledby={`${id}-p`}>
            {recentLow && current !== null && (
              <motion.button type="button" className={`preset preset-low${busy === "low" ? " is-busy" : ""}`} disabled={busy !== null}
                onClick={() => { setCustom(false); track({ price: recentLow.price }, "low"); }}
                initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.02 }}
                whileTap={reduce ? undefined : { scale: 0.97 }}>
                <span className="preset-pct">{t("presetLow", { date: lowDay! })}</span>
                <span className="preset-price">{t("presetLowHint", { price: f(recentLow.price) })}</span>
              </motion.button>
            )}
            {presets.map((p, i) => (
              <motion.button key={p.from} type="button" className={`preset${busy === `p${p.from}` ? " is-busy" : ""}`} disabled={busy !== null}
                onClick={() => { setCustom(false); track(p.target !== null ? { price: p.target } : { dropPct: p.from }, `p${p.from}`); }}
                initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 + i * 0.06 }}
                whileTap={reduce ? undefined : { scale: 0.97 }}>
                <span className="preset-pct">{p.to ? t("presetRange", { from: p.from, to: p.to }) : t("presetMore", { from: p.from })}</span>
                <span className="preset-price">{p.target !== null ? t("presetTarget", { price: f(p.target) }) : t("presetFromFirst")}</span>
              </motion.button>
            ))}
            <motion.button type="button" className={`preset preset-custom${custom ? " is-on" : ""}`} aria-expanded={custom} disabled={busy !== null}
              onClick={() => setCustom((c) => !c)}
              initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 + presets.length * 0.06 }}>
              <span className="preset-pct">{t("presetCustom")}</span>
              <span className="preset-price">{t("presetCustomHint")}</span>
            </motion.button>
          </div>
        </>
      )}
      <AnimatePresence initial={false}>
        {custom && (
          <motion.div key="custom" className="custom-target" initial={reduce ? false : { height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }}
            exit={reduce ? { opacity: 0, transition: { duration: 0 } } : { height: 0, opacity: 0 }} transition={{ duration: 0.2 }}>
            <div className="field">
              <label htmlFor={`${id}-t`}>{t("targetLabel")}</label>
              <input id={`${id}-t`} inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value)} autoFocus />
            </div>
            <button className={`btn btn-stamp${busy !== null ? " is-busy" : ""}`} type="submit" disabled={busy !== null} style={{ width: "100%" }}>{t("submit")}</button>
          </motion.div>
        )}
      </AnimatePresence>
      {msg && <p className="form-msg is-error" role="alert">{msg}</p>}
    </motion.form>
  );

  const channelSteps = (
    <>
      <p className="channel-title" id={`${id}-ch`}>{t("channelTitle")}</p>
      {/* Their price is already here and nobody can tell them (the owner, 2 Dec 2026): say it first. */}
      {tracked?.price != null && (current !== null && current <= tracked.price
        ? <p className="channel-met">{t("metKaspi", { price: f(current) })}</p>
        : storeLow && storeLow.price <= tracked.price ? <p className="channel-met">{t("metStore", { store: storeLow.name, price: f(storeLow.price) })}</p> : null)}
      <p className="channel-text">{mail === "sent" ? t("channelConfirm") : t("channelText")}</p>
      {tg.url ? (
        <>
          <a className={`btn btn-stamp${waitTg ? "" : " is-pulse"}`} href={tg.url} target="_blank" rel="noopener" style={{ width: "100%" }} onClick={tapTg}>{t("telegramConnect")}</a>
          <p className="note">{waitTg ? t("telegramWaiting") : t("telegramHint")}</p>
        </>
      ) : !initial.emailReady ? <p className="note">{t("telegramSoon")}</p> : null}
      {tg.url && !others && mail === "form" ? (
        <button type="button" className="link-btn channel-others" aria-expanded={false} onClick={() => setOthers(true)}>{t("otherWays")}</button>
      ) : (
        <>
          {tg.url && <p className="or-rule"><span>{t("or")}</span></p>}
          {/* No Telegram, no email wanted: the browser itself (migration 0038). Hidden where the browser has none. */}
          <PushConnect where="push" onOn={() => setPushOn(true)} />
          {initial.emailReady && <EmailConnect initial={mailInitial} onState={setMail} />}
        </>
      )}
      {(tg.url || initial.emailReady) && <ConsentNote />}
    </>
  );

  const done = tracked !== null && !open ? (
    <motion.div key="tracked" className="track-card" role="status" {...swap}>
      <motion.span className="stamp" initial={just && !reduce ? { scale: 1.9, opacity: 0, rotate: -14 } : false}
        animate={{ scale: 1, opacity: 0.92, rotate: -4 }} transition={{ type: "spring", stiffness: 520, damping: 17, delay: 0.1 }}>
        {reached ? t("trackingStamp") : t("almostStamp")}
      </motion.span>
      <p className="track-target">
        {just && (
          <svg className="track-check" viewBox="0 0 24 24" aria-hidden>
            <motion.path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"
              initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.35, delay: 0.35 }} />
          </svg>
        )}
        {tracked.price !== null ? t("yourTarget", { price: f(tracked.price) }) : t("yourDrop", { pct: tracked.pct ?? 0 })}
      </p>
      {/* «Сообщим…» only once there is somewhere to write: until then the next step says it plainly (16 Nov). */}
      {reached && <p className="note">{tracked.price === null ? t("dropNote") : current === null ? t("firstPriceNote") : t("targetNote")}</p>}
      {reached ? (
        <>
          {/* One channel is enough (the owner, 18 Nov): show the one that works, offer nothing else. */}
          {tg.linked ? <p className="channel-ok">✓ {t("telegramLinked")}</p>
            : pushOn ? <p className="channel-ok">✓ {tp("onAny")}</p>
            : initial.emailReady ? <EmailConnect initial={mailInitial} onState={setMail} /> : null}
        </>
      ) : sheet ? null : (
        <motion.div className="channel-needed" role="alert" ref={channelRef}
          initial={reduce ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: just ? 0.55 : 0, duration: 0.3 }}>
          {channelSteps}
        </motion.div>
      )}
      {/* Just set a price: the moment to invite them onto the leaderboard (14 Nov). */}
      {just && reached && <BoardNudge />}
      <div className="track-actions">
        <button type="button" className="link-btn" onClick={() => setOpen(true)}>{t("change")}</button>
        <Link href="/my">{t("myItems")}</Link>
      </div>
    </motion.div>
  ) : null;

  return (
    <div className="side-panel" ref={panel}>
      <div className="perforation" aria-hidden />
      {/* The sheet: the same next step, over the page (see `sheet` above). */}
      <dialog ref={sheetRef} className="channel-sheet" aria-labelledby={sheet ? `${id}-ch` : undefined}
        onClose={() => setSheet(false)} onCancel={() => setSheet(false)}
        onClick={(e) => { if (e.target === e.currentTarget) setSheet(false); }}>
        {sheet && !reached && tracked !== null && (
          <div className="channel-sheet-card channel-needed">
            <p className="channel-sheet-saved">
              <span aria-hidden>✓ </span>{tracked.price !== null ? t("yourTarget", { price: f(tracked.price) }) : t("yourDrop", { pct: tracked.pct ?? 0 })}
            </p>
            {channelSteps}
            <button type="button" className="link-btn channel-sheet-later" onClick={() => setSheet(false)}>{t("sheetLater")}</button>
          </div>
        )}
      </dialog>

      <AnimatePresence mode="wait" initial={false}>
        {done ?? (!open ? (
          <motion.div key="coupon" exit={{ opacity: 0, transition: { duration: 0 } }}>
            <TearCoupon onTorn={() => setTimeout(() => setOpen(true), 450)}>
              <div className="coupon-head"><span>{tr("couponLabel")}</span><span>№ {productId.slice(-4)}</span></div>
              <div className="coupon-price">{recentLow ? f(recentLow.price) : presets[1]?.target != null ? f(presets[1].target) : "—"}</div>
              <div className="coupon-hint">{tr("couponDrag")}</div>
            </TearCoupon>
          </motion.div>
        ) : form)}
      </AnimatePresence>
      <AnimatePresence>
        {related && tracked !== null && reached && (
          <motion.div key="related" className="related" initial={just && !reduce ? { opacity: 0, y: 24 } : false} animate={{ opacity: 1, y: 0 }}
            transition={{ type: "spring", stiffness: 200, damping: 24, delay: just ? 0.7 : 0 }} data-pop={just ? "" : undefined}>
            {related}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
