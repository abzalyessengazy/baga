import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { addEvent, getSql } from "@baga/db";
import { TELEGRAM_CHANNEL_URL } from "@/lib/site";

const BOTS = /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|scanner|proofpoint|mimecast|barracuda/i;
const FROM = /^(home|invite_tg|invite_email|[a-z_]{1,24})$/;

/**
 * /go/tg?from=…: the way to the Telegram channel (the owner, 9 Dec 2026: «track how many people will click»). Each
 * click is a "tg_channel" event (migration 0052) whose detail says where it came from; link scanners and crawlers are
 * left out. Then straight to t.me. No IP or user agent is stored.
 */
async function toChannel(req: Request) {
  const u = new URL(req.url);
  const from = u.searchParams.get("from") ?? "";
  const sql = getSql();
  if (sql && u.hostname !== "localhost" && !BOTS.test(req.headers.get("user-agent") ?? "")) {
    await addEvent(sql, { name: "tg_channel", sid: randomBytes(12).toString("base64url"), vid: null, locale: null, device: null,
      source: null, externalId: null, detail: FROM.test(from) ? from : "other" }).catch(() => {}); // before migration 0052: not counted
  }
  return NextResponse.redirect(TELEGRAM_CHANNEL_URL, 302);
}

/** Click-through to Kaspi from emails and product pages; records alert clicks for validation metrics. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (id === "tg") return toChannel(req);
  if (!/^\d{5,12}$/.test(id)) return NextResponse.redirect(new URL("/", req.url));
  const n = new URL(req.url).searchParams.get("n");
  const sql = getSql();
  if (sql && n && /^\d+$/.test(n)) await sql`update notifications set clicked_at = coalesce(clicked_at, now()) where id = ${Number(n)}`.catch(() => {});
  return NextResponse.redirect(`https://kaspi.kz/shop/p/-${id}/`, 302);
}
