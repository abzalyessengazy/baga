"use client";
import { useTranslations } from "next-intl";
import { PasteForm } from "./PasteForm";
import { MarketReceipt } from "./MarketReceipt";
import { MyStrip } from "./MyStrip";
import { DropsHint } from "./DropsHint";
import { FromVideo } from "./FromVideo";
import { ShareButton } from "./ShareButton";

export function HomeHero() {
  const t = useTranslations("home");
  const ts = useTranslations("share");
  return (
    <section className="wrap hero">
      <div className="hero-copy">
        <h1 className="headline">{t("headline")}</h1>
        <p className="subline">{t("subline")}</p>
        <FromVideo />
        <PasteForm />
        <DropsHint />
        <MyStrip />
        <div className="share-home"><ShareButton path="" text={ts("home")} label={ts("homeButton")} /></div>
      </div>
      <MarketReceipt />
    </section>
  );
}
