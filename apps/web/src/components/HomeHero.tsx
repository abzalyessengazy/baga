"use client";
import { useTranslations } from "next-intl";
import { PasteForm } from "./PasteForm";
import { MarketReceipt } from "./MarketReceipt";
import { MyStrip } from "./MyStrip";
import { DropsHint } from "./DropsHint";
import { FromVideo } from "./FromVideo";
import { TelegramChannel } from "./TelegramChannel";

export function HomeHero() {
  const t = useTranslations("home");
  return (
    <section className="wrap hero">
      <div className="hero-copy">
        <h1 className="headline">{t("headline")}</h1>
        <p className="subline">{t("subline")}</p>
        <FromVideo />
        <PasteForm />
        <DropsHint />
        <MyStrip />
        {/* The channel in place of «Поделиться BAĞA с другом» (the owner, 9 Dec 2026). */}
        <TelegramChannel />
      </div>
      <MarketReceipt />
    </section>
  );
}
