import { NextResponse } from "next/server";
import { bfCounts, salePhase } from "@baga/core";
import { almatyToday, blackFridayRows, getSql } from "@baga/db";

/**
 * The Black Friday page's counts for the home banner (the owner, 29 Nov 2026: the sale was not obvious on the home
 * page). The home page is static, so the banner asks here; cached for an hour, the same rows as /black-friday.
 */
export const revalidate = 3600;

export async function GET() {
  const sql = getSql();
  const today = sql ? await almatyToday(sql).catch(() => null) : null;
  if (!sql || !today || !salePhase(today) || salePhase(today) === "before") return NextResponse.json(null);
  const rows = await blackFridayRows(sql, today).catch(() => []);
  return NextResponse.json(rows.length ? bfCounts(rows) : null);
}
