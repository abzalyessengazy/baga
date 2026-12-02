import "server-only";
import { getSql, getProductByExternalId, searchProducts, relatedProducts, type CatalogItem, type RelatedLists } from "@baga/db";
import { searchTokens } from "@baga/core";

export type { CatalogItem };

/** Search BAGA's own catalog by title words, or by Kaspi product id. Never contacts Kaspi. */
export async function searchCatalog(q: string, limit = 8): Promise<CatalogItem[]> {
  const sql = getSql();
  if (!sql) return [];
  const id = q.trim().match(/^\d{5,12}$/)?.[0];
  if (id) {
    const row = await getProductByExternalId(sql, id);
    return row ? [{ externalId: row.externalId, title: row.title, imageUrl: row.imageUrl, minPrice: row.currentMinPrice, inStock: row.inStock }] : [];
  }
  return searchProducts(sql, searchTokens(q), limit);
}

/**
 * «Похожие товары» (relatedProducts, the owner 2 Dec 2026): the same Kaspi category as the product the visitor opened or
 * added, then its parent category; with none, products in its price range. Never random, never other categories' items.
 */
export async function alreadyTracked(externalId: string, slug: string | null, limit = 8): Promise<RelatedLists> {
  const sql = getSql();
  if (!sql) return { similar: [], priceRange: [] };
  // An extra on the page: if the database hiccups, the page shows without it.
  try {
    return await relatedProducts(sql, externalId, slug, limit);
  } catch (e) {
    console.error(`[related] ${e}`);
    return { similar: [], priceRange: [] };
  }
}
