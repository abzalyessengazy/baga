import { getTranslations } from "next-intl/server";
import type { CatalogItem } from "@/lib/catalog";
import { CatalogList } from "./CatalogList";

/** Products of the same category, or else of the same price range (relatedProducts); nothing when neither is known. */
export async function Related({ lists, locale }: { lists: { similar: CatalogItem[]; priceRange: CatalogItem[] }; locale: "ru" | "kk" }) {
  const t = await getTranslations("product");
  const { similar, priceRange } = lists;
  if (!similar.length && !priceRange.length) return null;
  return (
    <>
      {similar.length > 0 && (
        <>
          <h2>{t("similarTracked")}</h2>
          <CatalogList items={similar} locale={locale} outOfStock={t("outOfStock")} />
        </>
      )}
      {priceRange.length > 0 && (
        <>
          <h2>{t("samePriceTracked")}</h2>
          <CatalogList items={priceRange} locale={locale} outOfStock={t("outOfStock")} />
        </>
      )}
    </>
  );
}
