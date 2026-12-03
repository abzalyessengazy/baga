import { describe, expect, it, vi } from "vitest";
import { renderTelegramAlert, renderTelegramBoughtAsk, sendTelegram, sendTelegramCard } from "./telegram";

const base = { title: "Apple iPhone 18 Pro <256Gb>", target: 600_000, offerCount: 12, productUrl: "https://bagaapp.com/ru/p/1", kaspiUrl: "https://bagaapp.com/go/1?n=5" };

describe("renderTelegramAlert", () => {
  it("first price above the target promises a later message", () => {
    const m = renderTelegramAlert({ ...base, type: "first_price", locale: "ru", price: 650_000 });
    expect(m.html).toContain("🧾 <b>Проверили цену для вас</b>");
    expect(m.html).toMatch(/Сейчас на Kaspi: <b>650\s000\s₸<\/b> · продавцов: 12/);
    expect(m.html).toMatch(/Ваша цена: 600\s000\s₸/);
    expect(m.html).toMatch(/До вашей цены: 50\s000\s₸ \(−8%\)/);
    expect(m.html).toContain("Напишем, как только цена опустится до вашей.");
  });
  it("a card: the photo, the 30-day low below today's price, the cheapest seller on a hit, and «Мои товары»", () => {
    const m = renderTelegramAlert({ ...base, type: "target_reached", locale: "ru", price: 590_000, low30: 580_000, seller: "Технодом <1>", myUrl: "https://bagaapp.com/ru/my", imageUrl: "https://img/x.jpg" });
    expect(m.photo).toBe("https://img/x.jpg");
    expect(m.html).toMatch(/Самая низкая за 30 дней: 580\s000\s₸/);
    expect(m.html).toMatch(/Ниже вашей на 10\s000\s₸/);
    expect(m.html).toContain("Дешевле всех: Технодом &lt;1&gt;");
    expect(m.buttons.map((b) => b.text)).toEqual(["🛒 Открыть на Kaspi", "📈 История цены в BAĞA", "🧾 Мои товары"]);
    expect(m.html.length).toBeLessThan(1000);
  });
  it("escapes the product title for Telegram HTML", () => {
    const m = renderTelegramAlert({ ...base, type: "target_reached", locale: "ru", price: 590_000 });
    expect(m.html).toContain("<b>Apple iPhone 18 Pro &lt;256Gb&gt;</b>");
  });
  it("target reached, in Kazakh, with Kaspi first and BAĞA second", () => {
    const m = renderTelegramAlert({ ...base, type: "target_reached", locale: "kk", price: 590_000 });
    expect(m.html).toContain("Баға сіздің бағаңызға жетті!");
    expect(m.buttons).toEqual([
      { text: "🛒 Kaspi-де ашу", url: "https://bagaapp.com/go/1?n=5" },
      { text: "📈 BAĞA-дағы баға тарихы", url: "https://bagaapp.com/ru/p/1" },
    ]);
  });
  it("out of stock says so instead of a price", () => {
    const m = renderTelegramAlert({ ...base, type: "first_price", locale: "ru", price: null, offerCount: 0 });
    expect(m.html).toContain("сейчас нет в продаже");
  });
  it("a percentage target still waiting for a price leaves out the target line", () => {
    const m = renderTelegramAlert({ ...base, type: "first_price", locale: "ru", price: null, target: null, offerCount: 0 });
    expect(m.html).not.toContain("Ваша цена");
    expect(m.html).toContain("Напишем, как только цена опустится до вашей.");
  });
});

describe("renderTelegramBoughtAsk", () => {
  const code = "0123456789abcdef0123456789abcdef"; // 32 hex, as the collector makes it
  it("asks with three answer buttons that fit Telegram's 64-byte callback limit", () => {
    const m = renderTelegramBoughtAsk({ locale: "ru", title: "Apple iPhone 18 Pro <256Gb>", code });
    expect(m.html).toContain("🛍 <b>Вы купили?</b>");
    expect(m.html).toContain("<b>Apple iPhone 18 Pro &lt;256Gb&gt;</b>");
    expect(m.buttons.map((b) => ("callback_data" in b ? b.callback_data : ""))).toEqual([`b:${code}:yes`, `b:${code}:later`, `b:${code}:no`]);
    for (const b of m.buttons) expect(Buffer.byteLength("callback_data" in b ? b.callback_data : "")).toBeLessThanOrEqual(64);
  });
  it("speaks Kazakh", () => {
    const m = renderTelegramBoughtAsk({ locale: "kk", title: "X", code });
    expect(m.html).toContain("Сатып алдыңыз ба?");
    expect(m.buttons[0]!.text).toBe("Иә, сатып алдым");
  });
});

describe("a send that timed out", () => {
  const timeout = () => Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
  it("is given up (it may have arrived), while no connection at all is retried", async () => {
    vi.stubGlobal("fetch", async () => { throw timeout(); });
    await expect(sendTelegram("t", "1", { html: "x", buttons: [] })).rejects.toMatchObject({ name: "DeliveryError", permanent: true });
    vi.stubGlobal("fetch", async () => { throw new TypeError("fetch failed"); });
    await expect(sendTelegram("t", "1", { html: "x", buttons: [] })).rejects.toThrow("fetch failed");
    vi.unstubAllGlobals();
  });
  it("sends no text copy after a photo card that timed out", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => { calls++; throw timeout(); });
    await expect(sendTelegramCard("t", "1", { html: "x", buttons: [], photo: "https://img" })).rejects.toMatchObject({ permanent: true });
    expect(calls).toBe(1);
    vi.unstubAllGlobals();
  });
});

describe("a late alert", () => {
  const hit = { ...base, type: "target_reached" as const, locale: "ru" as const, price: 590_000, checkedAt: new Date("2026-11-19T09:12:00Z") };
  it("says when the price was seen when it goes out on a later day, and nothing on the same day", () => {
    expect(renderTelegramAlert({ ...hit, now: new Date("2026-11-20T05:00:00Z") }).html).toContain("🕒 Проверено: 19.11, 14:12");
    expect(renderTelegramAlert({ ...hit, now: new Date("2026-11-19T12:00:00Z") }).html).not.toContain("🕒");
  });
});

describe("«Всё ещё ждёте?»", () => {
  it("offers the 30-day low as the target only when it is above the target", async () => {
    const { renderTelegramWaitingAsk } = await import("./telegram");
    const m = renderTelegramWaitingAsk({ locale: "ru", title: "iPhone", code: "abcdefghijklmnop", target: 400_000, current: 520_000, low30: 500_000, productUrl: "https://x/ru/p/1" });
    expect(m.html).toContain("на 20% ниже самой низкой");
    expect(m.buttons.map((b) => ("callback_data" in b ? b.callback_data : b.url))).toEqual([
      "w:abcdefghijklmnop:keep", "w:abcdefghijklmnop:low", "w:abcdefghijklmnop:stop", "https://x/ru/p/1"]);
    const k = renderTelegramWaitingAsk({ locale: "kk", title: "iPhone", code: "abcdefghijklmnop", target: 400_000, current: 520_000, low30: null, productUrl: "https://x/kk/p/1" });
    expect(k.buttons).toHaveLength(3);
  });
});
