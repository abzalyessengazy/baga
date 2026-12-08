"use client";
import { useTranslations } from "next-intl";
import { usePathname } from "@/i18n/navigation";
import { TOUR_EVENT } from "./Tour";

/** «Показать подсказки» in the footer, on product pages only: plays the page tour (Tour.tsx) again. */
export function TourReplay() {
  const t = useTranslations("tour");
  const path = usePathname();
  if (!/^\/p\/\d{5,12}\/?$/.test(path)) return null;
  return (
    <p><button type="button" className="link-btn" onClick={() => window.dispatchEvent(new Event(TOUR_EVENT))}>{t("replay")}</button></p>
  );
}
