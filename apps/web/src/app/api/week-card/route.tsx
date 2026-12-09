import { ImageResponse } from "next/og";
import { formatTenge } from "@baga/core";
import { getSql, weeklyChannelData, type CheaperThere, type Mover } from "@baga/db";
import { ogFonts, ogMessages } from "@/og/card";

/**
 * The weekly Telegram post as one picture (the owner, 9 Dec 2026: «really hard to read, maybe a table»): the week's
 * drops and rises, and per store what is cheaper there than on Kaspi, as tables on the receipt. The same selection as
 * the post (weeklyChannelData). Observed prices only; the stores' check day shown. `?l=ru|kk&d=YYYY-MM-DD` (the day
 * only keeps each week's picture apart in caches).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const C = { counter: "#dde0e4", paper: "#fbfbf7", ink: "#1d2025", soft: "#5d6168", faint: "#8b8f96", rule: "#d6d8dc", stamp: "#5b47e0", red: "#c23b2c" };
// A store's own colour only for its name chip (design language); Technodom's orange takes ink text.
const CHIP: Record<string, { bg: string; fg: string }> = { halyk: { bg: "#007f4b", fg: "#fff" }, sulpak: { bg: "#d71a21", fg: "#fff" }, technodom: { bg: "#fc6b3f", fg: C.ink } };
const ORDER = ["halyk", "sulpak", "technodom"];
const W = 1200, ROW = 56, NAME = 34;

const cut = (s: string) => {
  const t = s.split(" / ")[0]!.replace(/^(Смартфон|Монитор|Телевизор|Холодильник|Ноутбук|Стиральная машина|Пылесос|Наушники|Электрочайник|Робот-пылесос)\s+/i, "").trim();
  return t.length > NAME ? `${t.slice(0, NAME - 1).trimEnd()}…` : t;
};

export async function GET(req: Request) {
  const u = new URL(req.url);
  const L = u.searchParams.get("l") === "kk" ? "kk" : "ru";
  const t = ogMessages(L, "og");
  const tw = ogMessages(L, "weekCard");
  const sql = getSql();
  if (!sql) return new Response("no database", { status: 503 });
  const d = await weeklyChannelData(sql);
  const f = (n: number) => formatTenge(n, L);
  const name = (x: { title: string; titleKk: string | null }) => cut((L === "kk" && x.titleKk) || x.title);
  const day = (x: Date) => new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", timeZone: "Asia/Almaty" }).format(x);
  const stores = ORDER.map((st) => d.stores.filter((r) => r.store === st)).filter((rs) => rs.length);

  const Head = ({ cols }: { cols: [string, string, string, string] }) => (
    <div style={{ display: "flex", fontFamily: "Mono", fontSize: 20, color: C.soft, letterSpacing: 1, padding: "0 4px 8px", borderBottom: `2px solid ${C.rule}` }}>
      <span style={{ display: "flex", flex: 1 }}>{cols[0]}</span>
      <span style={{ width: 200, justifyContent: "flex-end", display: "flex" }}>{cols[1]}</span>
      <span style={{ width: 200, justifyContent: "flex-end", display: "flex" }}>{cols[2]}</span>
      <span style={{ width: 190, justifyContent: "flex-end", display: "flex" }}>{cols[3]}</span>
    </div>
  );
  const Row = ({ n, a, b, change, up, strike }: { n: string; a: string; b: string; change: string; up: boolean; strike: boolean }) => (
    <div style={{ display: "flex", alignItems: "center", height: ROW, padding: "0 4px", borderBottom: `1px solid ${C.rule}`, fontSize: 23 }}>
      <span style={{ display: "flex", flex: 1, minWidth: 0, fontWeight: 700, fontSize: 22, paddingRight: 12, overflow: "hidden", whiteSpace: "nowrap" }}>{n}</span>
      <span style={{ width: 200, display: "flex", justifyContent: "flex-end", fontFamily: "Mono", color: C.soft, textDecoration: strike ? "line-through" : "none" }}>{a}</span>
      <span style={{ width: 200, display: "flex", justifyContent: "flex-end", fontFamily: "Mono", fontWeight: 700 }}>{b}</span>
      <span style={{ width: 190, display: "flex", justifyContent: "flex-end", fontFamily: "Mono", fontWeight: 700, color: up ? C.red : C.stamp }}>{change}</span>
    </div>
  );
  const Title = ({ text, color = C.stamp }: { text: string; color?: string }) => (
    <div style={{ display: "flex", alignItems: "center", gap: 14, fontSize: 30, fontWeight: 700, margin: "30px 0 14px" }}>
      <span style={{ display: "flex", width: 8, height: 30, background: color, borderRadius: 2 }} />{text}
    </div>
  );
  const moves = (ms: Mover[], tenge = false) => ms.map((m) => (
    <Row key={m.externalId} n={name(m)} a={f(m.was)} b={f(m.now)} up={m.now > m.was} strike
      change={`${m.now > m.was ? "+" : "−"}${tenge ? f(Math.abs(m.now - m.was)) : `${Math.abs(m.pct)}%`}`} />
  ));
  const storeRows = (rs: CheaperThere[]) => rs.map((r) => (
    <Row key={r.externalId} n={name(r)} a={f(r.kaspiPrice)} b={f(r.storePrice)} up={false} strike={false} change={`−${Math.abs(r.pct)}%`} />
  ));
  const moveCols: [string, string, string, string] = [tw("colProduct"), tw("colWas"), tw("colNow"), tw("colChange")];

  const sections = (d.pct.length ? 1 : 0) + (d.tenge.length ? 1 : 0) + (d.up.length ? 1 : 0) + (stores.length ? 1 : 0);
  const rows = d.pct.length + d.tenge.length + d.up.length + stores.reduce((a, rs) => a + rs.length, 0);
  const height = 280 + sections * 112 + stores.length * 64 + rows * ROW;

  const card = (
    <div style={{ width: "100%", height: "100%", display: "flex", background: C.counter, padding: 36, fontFamily: "Onest" }}>
      <div style={{ display: "flex", flexDirection: "column", flex: 1, background: C.paper, padding: "34px 40px 28px", borderRadius: 6, color: C.ink }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", fontFamily: "Mono", paddingBottom: 18, borderBottom: `3px dashed ${C.faint}` }}>
          <span style={{ fontSize: 34, fontWeight: 700, letterSpacing: 2 }}>BAĞA</span>
          <span style={{ fontSize: 22, color: C.soft, letterSpacing: 3 }}>{tw("tag", { date: day(new Date(`${u.searchParams.get("d") ?? new Date().toISOString().slice(0, 10)}T12:00:00Z`)) })}</span>
        </div>
        {d.pct.length > 0 && <div style={{ display: "flex", flexDirection: "column" }}><Title text={tw("down")} /><Head cols={moveCols} />{moves(d.pct)}</div>}
        {d.tenge.length > 0 && <div style={{ display: "flex", flexDirection: "column" }}><Title text={tw("tenge")} /><Head cols={moveCols} />{moves(d.tenge, true)}</div>}
        {d.up.length > 0 && <div style={{ display: "flex", flexDirection: "column" }}><Title text={tw("up")} color={C.red} /><Head cols={moveCols} />{moves(d.up)}</div>}
        {stores.length > 0 && <div style={{ display: "flex", flexDirection: "column" }}>
          <Title text={tw("stores")} color={C.ink} />
          <Head cols={[tw("colProduct"), "Kaspi", tw("colThere"), tw("colChange")]} />
          {stores.map((rs) => (
            <div key={rs[0]!.store} style={{ display: "flex", flexDirection: "column" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 14, margin: "18px 0 4px" }}>
                <span style={{ display: "flex", background: CHIP[rs[0]!.store]?.bg ?? C.ink, color: CHIP[rs[0]!.store]?.fg ?? "#fff", fontWeight: 700, fontSize: 22, padding: "5px 14px", borderRadius: 6 }}>{rs[0]!.storeName}</span>
                <span style={{ fontFamily: "Mono", fontSize: 19, color: C.soft }}>{tw("checked", { date: day(rs.reduce((a, r) => (r.observedAt < a ? r.observedAt : a), rs[0]!.observedAt)) })}</span>
              </div>
              {storeRows(rs)}
            </div>
          ))}
        </div>}
        <div style={{ display: "flex", flex: 1 }} />
        <div style={{ display: "flex", justifyContent: "space-between", fontFamily: "Mono", fontSize: 20, color: C.soft, paddingTop: 18, marginTop: 24, borderTop: `3px dashed ${C.faint}` }}>
          <span>{stores.length ? tw("noteStores") : tw("note")}</span>
          <span style={{ color: C.stamp, fontWeight: 700 }}>{t("site")}</span>
        </div>
      </div>
    </div>
  );
  return new ImageResponse(card, { width: W, height, fonts: await ogFonts(), headers: { "Cache-Control": "public, max-age=3600, s-maxage=86400" } });
}
