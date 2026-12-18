import { describe, expect, it } from "vitest";
import { newsSender, renderAlertEmail, renderBoughtEmail } from "./email";

const base = {
  title: "Apple iPhone 18 Pro <256Gb>", target: 600_000, seller: "Технодом", offerCount: 12,
  productUrl: "https://bagaapp.com/ru/p/1", kaspiUrl: "https://bagaapp.com/go/1?n=5", stopUrl: "https://bagaapp.com/ru/email?stop=abc",
};

describe("renderAlertEmail", () => {
  it("target reached names the cheapest seller and links to unsubscribe", () => {
    const m = renderAlertEmail({ ...base, type: "target_reached", locale: "ru", price: 590_000 });
    expect(m.subject).toBe("Цена дошла до вашей: Apple iPhone 18 Pro <256Gb>");
    expect(m.html).toContain("Технодом");
    expect(m.html).toContain("https://bagaapp.com/ru/email?stop=abc");
    expect(m.text).toMatch(/Сейчас на Kaspi: 590\s000\s₸/);
  });
  it("escapes the product title in HTML", () => {
    const m = renderAlertEmail({ ...base, type: "target_reached", locale: "ru", price: 590_000 });
    expect(m.html).toContain("Apple iPhone 18 Pro &lt;256Gb&gt;");
    expect(m.html).not.toContain("<256Gb>");
  });
  it("first price above the target promises a later email, in Kazakh", () => {
    const m = renderAlertEmail({ ...base, type: "first_price", locale: "kk", price: 650_000 });
    expect(m.subject).toContain("Бағаны тексердік");
    expect(m.text).toContain("Баға сіздің бағаңызға дейін түскен бойда жазамыз.");
    expect(m.text).toContain("Сатушылар: 12");
  });
  it("a target alert stays a plain letter without a photo", () => {
    const m = renderAlertEmail({ ...base, type: "target_reached", locale: "ru", price: 590_000, imageUrl: "https://img/x.jpg" });
    expect(m.html).not.toContain("<img");
  });
  it("a plain letter with the photo (first price, 18 Dec), one link besides unsubscribe, the gap and the 30-day low", () => {
    const m = renderAlertEmail({ ...base, type: "first_price", locale: "ru", price: 650_000, low30: 640_000, imageUrl: "https://img/x.jpg", myUrl: "https://bagaapp.com/ru/my" });
    expect(m.html).toContain('<img src="https://img/x.jpg"');
    expect(m.html.match(/<a /g)?.length).toBe(2);
    expect(m.subject).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(m.text).toMatch(/До вашей цены: 50\s000\s₸ \(−8%\)/);
    expect(m.text).toMatch(/Самая низкая за 30 дней: 640\s000\s₸/);
    expect(m.text).toContain("Открыть на Kaspi: https://bagaapp.com/go/1?n=5");
  });
  it("out of stock says so instead of a price", () => {
    const m = renderAlertEmail({ ...base, type: "first_price", locale: "ru", price: null, offerCount: 0 });
    expect(m.text).toContain("сейчас нет в продаже");
  });
});

describe("newsSender", () => {
  it("swaps the name part of the alerts address, keeps the display name; an override wins", () => {
    expect(newsSender("BAGA <alerts@bagaapp.com>")).toBe("BAGA <news@bagaapp.com>");
    expect(newsSender("alerts@bagaapp.com")).toBe("news@bagaapp.com");
    expect(newsSender("BAGA <alerts@bagaapp.com>", "BAĞA <hello@bagaapp.com>")).toBe("BAĞA <hello@bagaapp.com>");
  });
});

describe("renderBoughtEmail", () => {
  it("links each answer to the answer page and keeps the unsubscribe link", () => {
    const m = renderBoughtEmail({
      locale: "ru", title: "Apple iPhone 18 Pro <256Gb>", stopUrl: base.stopUrl,
      answerUrl: (a) => `https://bagaapp.com/ru/bought/abcdefabcdefabcdef?a=${a}`,
    });
    expect(m.subject).toBe("Вы купили? Apple iPhone 18 Pro <256Gb>");
    expect(m.html).toContain("Apple iPhone 18 Pro &lt;256Gb&gt;");
    for (const a of ["yes", "later", "no"]) expect(m.html).toContain(`/ru/bought/abcdefabcdefabcdef?a=${a}`);
    expect(m.text).toContain("Пока нет: https://bagaapp.com/ru/bought/abcdefabcdefabcdef?a=later");
    expect(m.html).toContain(base.stopUrl);
  });
});
