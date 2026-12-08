"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { track } from "@/lib/analytics";

/**
 * The product page tour (the owner, 8 Dec 2026): the first time a browser opens a product page, a few cards walk through
 * the page's parts, each one lighting up the real part: the price and verdict, the price history, other stores, Kaspi's
 * sellers, «Написать нам» and the coupon. A part the page does not have (no other stores) is left out. Shown once:
 * finished or skipped, it never comes back by itself; «Показать подсказки» in the footer (TourReplay) plays it again.
 * Never over the profile questionnaire. Each start, finish and skip is a funnel step ("tour", migration 0051).
 */
const KEY = "baga.tour";
export const TOUR_EVENT = "baga:tour";
/** Long enough for the page to settle (images, the coupon), well before the questionnaire's 3.5 s. */
const START_MS = 1500;
const GAP = 8;

const STEPS = [
  { id: "price", sel: "[data-tour=price]" },
  { id: "history", sel: "[data-tour=history]" },
  { id: "stores", sel: "[data-tour=stores]" },
  { id: "sellers", sel: "[data-tour=sellers]" },
  { id: "feedback", sel: "[data-tour=feedback]" },
  { id: "track", sel: ".product-grid > .side-panel" },
] as const;
type StepId = (typeof STEPS)[number]["id"];

const visible = (el: Element) => el.getClientRects().length > 0 && el.getBoundingClientRect().height > 0;
const found = (sel: string) => [...document.querySelectorAll(sel)].filter(visible);

/** The box around every visible element of a step, in viewport coordinates. */
function box(sel: string): { top: number; left: number; width: number; height: number } | null {
  const rs = found(sel).map((e) => e.getBoundingClientRect());
  if (!rs.length) return null;
  const top = Math.min(...rs.map((r) => r.top)), left = Math.min(...rs.map((r) => r.left));
  const bottom = Math.max(...rs.map((r) => r.bottom)), right = Math.max(...rs.map((r) => r.right));
  return { top: top - GAP, left: left - GAP, width: right - left + 2 * GAP, height: bottom - top + 2 * GAP };
}

const seen = () => { try { return !!localStorage.getItem(KEY); } catch { return true; } };
const markSeen = (how: string) => { try { localStorage.setItem(KEY, how); } catch { /* private mode */ } };

export function Tour({ externalId }: { externalId: string }) {
  const t = useTranslations("tour");
  const [steps, setSteps] = useState<StepId[] | null>(null);
  const [i, setI] = useState(0);
  const [spot, setSpot] = useState<ReturnType<typeof box>>(null);
  const [cardPos, setCardPos] = useState<React.CSSProperties>({});
  const card = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);

  const start = useCallback((how: "start" | "replay") => {
    if (document.querySelector(".quiz-veil")) return;
    // The page's parts in the order they appear (other stores sit below the sellers when none matched), then
    // «Написать нам» and the coupon to finish on.
    const at = (sel: string) => found(sel)[0]!.getBoundingClientRect().top;
    const page = STEPS.filter((s) => s.id !== "feedback" && s.id !== "track" && found(s.sel).length > 0).sort((a, b) => at(a.sel) - at(b.sel));
    const end = STEPS.filter((s) => (s.id === "feedback" || s.id === "track") && found(s.sel).length > 0);
    const have = [...page, ...end].map((s) => s.id);
    if (have.length < 2) return;
    setI(0);
    setSteps(have);
    track("tour", { externalId, detail: how });
  }, [externalId]);

  // The first product page in this browser, once.
  useEffect(() => {
    if (seen()) return;
    const timer = setTimeout(() => {
      // Someone already tracking this product is not new here.
      if (document.querySelector(".side-panel [role=status]")) { markSeen("tracking"); return; }
      start("start");
    }, START_MS);
    return () => clearTimeout(timer);
  }, [start]);

  // «Показать подсказки» in the footer.
  useEffect(() => {
    const on = () => start("replay");
    window.addEventListener(TOUR_EVENT, on);
    return () => window.removeEventListener(TOUR_EVENT, on);
  }, [start]);

  const step = steps ? STEPS.find((s) => s.id === steps[i])! : null;

  const close = useCallback((how: "done" | "skip") => {
    if (!steps) return;
    markSeen(how);
    track("tour", { externalId, detail: how === "done" ? "done" : `skip_${steps[i]}` });
    setSteps(null);
  }, [steps, i, externalId]);

  // Bring the step's part into view, near the top, so the card below never covers its start.
  useEffect(() => {
    if (!step) return;
    const el = found(step.sel)[0];
    if (!el) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const top = el.getBoundingClientRect().top + scrollY - (innerWidth < 640 ? 64 : 96);
    scrollTo({ top: Math.max(0, top), behavior: reduce ? "auto" : "smooth" });
    primary.current?.focus({ preventScroll: true });
  }, [step]);

  // Follow the part while the page scrolls, resizes or shifts.
  useLayoutEffect(() => {
    if (!step) return;
    let frame = 0;
    const place = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const b = box(step.sel);
        setSpot(b);
        if (innerWidth < 640 || !b || !card.current) { setCardPos({}); return; }
        // Wider screens: beside the part, below it when there is room, else above, else in the corner.
        const ch = card.current.offsetHeight, cw = card.current.offsetWidth;
        const left = Math.min(Math.max(16, b.left), innerWidth - cw - 16);
        if (b.top + b.height + 12 + ch <= innerHeight - 12) setCardPos({ top: b.top + b.height + 12, left });
        else if (b.top - 12 - ch >= 12) setCardPos({ top: b.top - 12 - ch, left });
        else setCardPos({ bottom: 16, right: 16 });
      });
    };
    place();
    addEventListener("scroll", place, { passive: true });
    addEventListener("resize", place);
    const ro = new ResizeObserver(place);
    ro.observe(document.body);
    return () => { cancelAnimationFrame(frame); removeEventListener("scroll", place); removeEventListener("resize", place); ro.disconnect(); };
  }, [step]);

  // Escape skips; Tab stays inside the card.
  useEffect(() => {
    if (!steps) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { close("skip"); return; }
      if (e.key !== "Tab" || !card.current) return;
      const f = [...card.current.querySelectorAll<HTMLElement>("button")];
      if (!f.length) return;
      const first = f[0]!, last = f[f.length - 1]!;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (!card.current.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [steps, close]);

  if (!steps || !step) return null;
  const last = i === steps.length - 1;
  return (
    <div className="tour" >
      <div className="tour-veil" aria-hidden onClick={(e) => e.stopPropagation()} />
      {spot && <div className="tour-spot" aria-hidden style={{ top: spot.top, left: spot.left, width: spot.width, height: spot.height }} />}
      <div className="tour-card receipt" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-text" ref={card} style={cardPos}>
        <div className="tour-head">
          <span className="tour-kicker">{t("kicker")}</span>
          <span className="tour-count">{t("count", { n: i + 1, all: steps.length })}</span>
        </div>
        <h2 id="tour-title" className="tour-title">{t(`${step.id}.title`)}</h2>
        <p id="tour-text" className="tour-text">{t(`${step.id}.text`)}</p>
        <div className="tour-actions">
          {!last && <button type="button" className="link-btn tour-skip" onClick={() => close("skip")}>{t("skip")}</button>}
          {i > 0 && <button type="button" className="btn btn-ghost" onClick={() => setI(i - 1)}>{t("back")}</button>}
          <button type="button" className="btn btn-stamp" ref={primary} onClick={() => last ? close("done") : setI(i + 1)}>{last ? t("done") : t("next")}</button>
        </div>
      </div>
    </div>
  );
}
