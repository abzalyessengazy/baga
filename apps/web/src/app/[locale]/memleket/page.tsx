import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { MemleketDraft } from "@/components/MemleketDraft";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "memleket" });
  // A draft: not indexed, not in the sitemap, not linked from the site (the owner, 29 Nov 2026).
  return { title: t("metaTitle"), description: t("metaDescription"), robots: { index: false, follow: false } };
}

/** BAĞA Memleket, a draft section for suppliers in public procurement: sample data only (components/MemleketDraft.tsx). */
export default async function MemleketPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <MemleketDraft />;
}
