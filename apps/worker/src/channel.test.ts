import { describe, expect, it } from "vitest";
import { renderChannelPost, renderDailyPost, renderWeeklyPost, renderStoresPost, isWeeklyDay, isStoresDay, pickForChannel, channelName } from "./channel";

const mover = { externalId: "123456", title: "Телевизор Samsung <55\">", titleKk: null, imageUrl: null, now: 199_990, was: 239_990, pct: -17, offerCount: 9, checkedAt: new Date("2026-11-04T04:30:00Z"), current: 199_990 };

describe("renderChannelPost", () => {
  it("one line per product: change, linked name, today's price", () => {
    const m = renderChannelPost({ locale: "ru", movers: [mover], site: "https://bagaapp.com", day: "2026-11-04", saleId: null });
    expect(m.html).toContain("📉 <b>Подешевели за неделю</b> · 04.11");
    expect(m.html).toContain('1️⃣ <a href="https://bagaapp.com/ru/p/123456?utm_source=tg_channel">Samsung &lt;55"&gt;</a>');
    expect(m.html).toMatch(/<s>239\s990\s₸<\/s> → <b>199\s990\s₸<\/b> · 🔻17%/);
    expect(m.photos).toEqual([]); // no photo: text with buttons
    expect(m.caption).toBeNull();
    expect(m.buttons[0]).toEqual({ text: "Все изменения цен", url: "https://bagaapp.com/ru/explore?utm_source=tg_channel" });
  });
  it("names a running sale, in Kazakh", () => {
    const m = renderChannelPost({ locale: "kk", movers: [mover], site: "https://bagaapp.com", day: "2026-11-04", saleId: "kaspiJuma202611" });
    expect(m.html).toContain("Kaspi Жұма жүріп жатыр");
    expect(m.html).toContain("/kk/p/123456");
  });
});

describe("daily and weekly channel posts", () => {
  const m = (id: string, was: number, now: number) => ({ externalId: id, title: `Товар ${id}`, titleKk: null, imageUrl: `https://img.example/${id}.jpg`, was, now, pct: Math.round(((now - was) / was) * 100) });
  it("daily: short header, no counts", () => {
    const p = renderDailyPost({ locale: "ru", drops: [m("111111", 100_000, 90_000)], site: "https://bagaapp.com", day: "2026-12-10", saleId: null });
    expect(p.html.split("\n")[0]).toBe("📉 <b>Подешевели сегодня</b> · 10.12");
    expect(p.html).toMatch(/1️⃣ <a [^>]+>111111<\/a>\n<s>100\s000\s₸<\/s> → <b>90\s000\s₸<\/b> · 🔻10%/);
    expect(p.photos).toEqual(["https://img.example/111111.jpg"]);
    expect(p.caption).toContain('<a href="https://bagaapp.com/ru/explore?utm_source=tg_channel">Все изменения цен</a>');
    expect(p.html).not.toMatch(/Проверили/);
    expect(p.html.split("\n")[1]).toMatch(/^💡 Главное: 111111 — на 10\s000\s₸ дешевле, чем вчера$/);
  });
  it("weekly: the week's drops like the daily post, rises in one line", () => {
    const p = renderWeeklyPost({ locale: "ru", pct: [m("1", 100_000, 80_000), m("2", 900_000, 850_000)], up: [m("3", 50_000, 60_000)], site: "https://bagaapp.com", day: "2026-12-14" })!;
    expect(p.html).toContain("🧾 <b>Итоги недели</b> · 14.12");
    expect(p.html).toContain("💡 Главное: 1 — на 20% дешевле, чем неделю назад");
    expect(p.html).toMatch(/2️⃣ <a[^\n]+\n<s>900\s000\s₸<\/s> → <b>850\s000\s₸<\/b> · 🔻6%/);
    expect(p.html).toMatch(/📈 Подорожали: <a [^>]+>3<\/a> \+20%/);
    expect(p.photos).toHaveLength(2);
    expect(renderWeeklyPost({ locale: "ru", pct: [m("9", 200_000, 98_000)], up: [], site: "x", day: "2026-12-14" })!.html).toMatch(/💡 Главное: 9 — вдвое дешевле, чем неделю назад: 98\s000\s₸/);
    expect(renderWeeklyPost({ locale: "kk", pct: [], up: [], site: "x", day: "2026-12-14" })).toBeNull();
  });
  it("names fit a line", () => {
    expect(channelName("Ноутбук ASUS TUF Gaming 16 16\" / Intel Core i5-14450HX / 16 Гб")).not.toContain("Intel");
    expect(channelName("x".repeat(60)).length).toBe(42);
  });
  it("Monday is the weekly day", () => {
    expect(isWeeklyDay("2026-12-14")).toBe(true);
    expect(isWeeklyDay("2026-12-10")).toBe(false);
  });
});

describe("pickForChannel", () => {
  const m = (id: string, title: string, was = 100, now = 80) => ({ externalId: id, title, titleKk: null, imageUrl: null, was, now, pct: -20 });
  it("leaves out gift bundles, a second colour at the same price, and skipped ids", () => {
    const got = pickForChannel([
      m("1", "Samsung Galaxy A07S 4 ГБ/128 ГБ зеленый", 89_390, 76_777), m("2", "Samsung Galaxy A07S 4 ГБ/128 ГБ фиолетовый", 89_300, 76_777),
      m("3", "Samsung Galaxy A17 черный + подарок"), m("4", "Xiaomi монитор"), m("5", "TCL телевизор"),
    ], 5, new Set(["5"]));
    expect(got.map((x) => x.externalId)).toEqual(["1", "4"]);
  });
});

describe("Thursday post: cheaper than Kaspi, per store", () => {
  const r = (store: string, storeName: string, id: string, kaspi: number, there: number) => ({ store, storeName, externalId: id, title: `Товар ${id}`, titleKk: null, imageUrl: `https://img/${id}.jpg`, category: null, storePrice: there, kaspiPrice: kaspi, pct: Math.round(((there - kaspi) / kaspi) * 100), observedAt: new Date("2026-12-10T05:00:00Z") });
  it("Halyk, Sulpak, Technodom in that order, numbered across, with the check day and the biggest saving on top", () => {
    const p = renderStoresPost({ locale: "ru", rows: [r("technodom", "Technodom", "3", 100_000, 90_000), r("halyk", "Halyk Market", "1", 200_000, 150_000)], site: "https://bagaapp.com", day: "2026-12-17" })!;
    expect(p.html.split("\n")[0]).toBe("🏪 <b>Дешевле, чем на Kaspi</b> · 17.12");
    expect(p.html).toMatch(/💡 Главное: 1 в Halyk Market — на 50\s000\s₸ дешевле, чем на Kaspi/);
    expect(p.html.indexOf("🟢 <b>Halyk Market</b> · проверено 10.12")).toBeLessThan(p.html.indexOf("🟠 <b>Technodom</b>"));
    expect(p.html).toMatch(/1️⃣ <a[^\n]+>1<\/a>\nKaspi 200\s000\s₸ → <b>150\s000\s₸<\/b> · 🔻25%/);
    expect(p.html).toMatch(/2️⃣ <a[^\n]+>3<\/a>/);
    expect(p.photos).toEqual(["https://img/1.jpg", "https://img/3.jpg"]);
    expect(renderStoresPost({ locale: "ru", rows: [], site: "x", day: "2026-12-17" })).toBeNull();
  });
  it("Thursday is the stores day", () => {
    expect(isStoresDay("2026-12-17")).toBe(true);
    expect(isStoresDay("2026-12-14")).toBe(false);
  });
});

describe("one product a category", () => {
  const m = (id: string, category: string, pct: number) => ({ externalId: id, title: `Товар ${id}`, titleKk: null, imageUrl: null, was: 100, now: 100 + pct + Number(id), pct, category });
  it("a second only for a drop of 30% or more, never a third", () => {
    const got = pickForChannel([m("1", "Мониторы", -51), m("2", "Мониторы", -20), m("3", "Мониторы", -44), m("4", "Мониторы", -40), m("5", "Холодильники", -10)], 5);
    expect(got.map((x) => x.externalId)).toEqual(["1", "3", "5"]);
  });
});
