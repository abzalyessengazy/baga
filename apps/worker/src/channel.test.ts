import { describe, expect, it } from "vitest";
import { renderChannelPost, renderDailyPost, renderWeeklyPost, isWeeklyDay, pickForChannel } from "./channel";

const mover = { externalId: "123456", title: "Телевизор Samsung <55\">", titleKk: null, imageUrl: null, now: 199_990, was: 239_990, pct: -17, offerCount: 9, checkedAt: new Date("2026-11-04T04:30:00Z"), current: 199_990 };

describe("renderChannelPost", () => {
  it("lists drops with the old price struck out and utm-tagged links", () => {
    const m = renderChannelPost({ locale: "ru", movers: [mover], site: "https://bagaapp.com", day: "2026-11-04", saleId: null });
    expect(m.html).toContain("📉 <b>Подешевели за неделю</b> · 04.11");
    expect(m.html).toContain('<a href="https://bagaapp.com/ru/p/123456?utm_source=tg_channel">');
    expect(m.html).toContain("&lt;55\"&gt;");
    expect(m.html).toMatch(/<s>239\s990\s₸<\/s> → <b>199\s990\s₸<\/b> · −17%/);
    expect(m.buttons).toEqual([{ text: "Все изменения цен", url: "https://bagaapp.com/ru/drops?utm_source=tg_channel" }]);
    expect(m.previewUrl).toBe("https://bagaapp.com/ru/p/123456?utm_source=tg_channel");
  });
  it("names a running sale, in Kazakh", () => {
    const m = renderChannelPost({ locale: "kk", movers: [mover], site: "https://bagaapp.com", day: "2026-11-04", saleId: "kaspiJuma202611" });
    expect(m.html).toContain("Kaspi Жұма жүріп жатыр");
    expect(m.html).toContain("/kk/p/123456");
  });
});

describe("daily and weekly channel posts", () => {
  const m = (id: string, was: number, now: number) => ({ externalId: id, title: `Товар ${id}`, titleKk: null, was, now, pct: Math.round(((now - was) / was) * 100) });
  it("daily: today's drops with the count of products checked", () => {
    const p = renderDailyPost({ locale: "ru", drops: [m("111111", 100_000, 90_000)], checked: 1262, dropCount: 7, site: "https://bagaapp.com", day: "2026-12-10", saleId: null });
    expect(p.html).toContain("📉 <b>Подешевели сегодня</b> · 10.12");
    expect(p.html).toMatch(/Проверили сегодня на Kaspi: 1\s262\. Подешевели на 5% и больше: 7\./);
    expect(p.html).toMatch(/<s>100\s000\s₸<\/s> → <b>90\s000\s₸<\/b> · −10%/);
    expect(p.buttons).toEqual([{ text: "Все изменения цен", url: "https://bagaapp.com/ru/drops?utm_source=tg_channel" }, { text: "Следить за своей ценой", url: "https://bagaapp.com/ru?utm_source=tg_channel" }]);
  });
  it("weekly: three sections, tenge in tenge, empty ones left out", () => {
    const p = renderWeeklyPost({ locale: "ru", pct: [m("1", 100_000, 80_000)], tenge: [m("2", 900_000, 850_000)], up: [], site: "https://bagaapp.com", day: "2026-12-14" })!;
    expect(p.html).toContain("🧾 <b>Итоги недели</b> · 14.12");
    expect(p.html).toContain("Подешевели сильнее всего");
    expect(p.html).toMatch(/· −50\s000\s₸/);
    expect(p.html).not.toContain("Подорожали");
    expect(renderWeeklyPost({ locale: "kk", pct: [], tenge: [], up: [], site: "x", day: "2026-12-14" })).toBeNull();
  });
  it("Monday is the weekly day", () => {
    expect(isWeeklyDay("2026-12-14")).toBe(true);
    expect(isWeeklyDay("2026-12-10")).toBe(false);
  });
});

describe("pickForChannel", () => {
  const m = (id: string, title: string, was = 100, now = 80) => ({ externalId: id, title, titleKk: null, was, now, pct: -20 });
  it("leaves out gift bundles, a second colour with the same prices, and skipped ids", () => {
    const got = pickForChannel([
      m("1", "Samsung Galaxy A07S 4 ГБ/128 ГБ зеленый"), m("2", "Samsung Galaxy A07S 4 ГБ/128 ГБ фиолетовый"),
      m("3", "Samsung Galaxy A17 черный + подарок"), m("4", "Xiaomi монитор"), m("5", "TCL телевизор"),
    ], 5, new Set(["5"]));
    expect(got.map((x) => x.externalId)).toEqual(["1", "4"]);
  });
});
