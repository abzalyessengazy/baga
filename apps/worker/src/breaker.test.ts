import { describe, expect, it } from "vitest";
import { CircuitBreaker, CityBreaker, retryAfterTime } from "./breaker";

describe("CircuitBreaker", () => {
  it("opens on the first blocking response (rule 6)", () => {
    const b = new CircuitBreaker();
    b.record(true);
    expect(b.openReason).toBeNull();
    b.record(false, true);
    expect(b.openReason).toMatch(/blocked/);
  });
  it("opens when an uncounted request (alert confirmation) was blocked", () => {
    const b = new CircuitBreaker();
    b.record(true);
    b.blockedOnce();
    expect(b.openReason).toMatch(/blocked/);
    expect(b.checked).toBe(1);
  });
  it("opens when more than 20% fail after 10 checks", () => {
    const b = new CircuitBreaker();
    for (let i = 0; i < 7; i++) b.record(true);
    for (let i = 0; i < 3; i++) b.record(false);
    expect(b.openReason).toMatch(/failure share/);
  });
  it("names the first failure's error in the stop reason (18 Dec 2026)", () => {
    const b = new CircuitBreaker();
    b.record(false, false, false, new Error("fetch failed: ETIMEDOUT"));
    for (let i = 0; i < 9; i++) b.record(false, false, false, new Error("later"));
    expect(b.openReason).toBe("failure share 100% over 10 checks (first: Error: fetch failed: ETIMEDOUT)");
  });
  it("names the refusal and its Retry-After in a block's reason (23 Dec 2026)", () => {
    const b = new CircuitBreaker();
    b.record(false, true, false, new Error("Sulpak answered 429 for u, retry-after 3600 s"));
    expect(b.openReason).toBe("blocked: 1 response(s) were 403/429 (first: Error: Sulpak answered 429 for u, retry-after 3600 s)");
  });
  it("stays closed on a healthy run", () => {
    const b = new CircuitBreaker();
    for (let i = 0; i < 50; i++) b.record(i % 20 !== 0);
    expect(b.openReason).toBeNull();
  });
  it("does not stop for a few responses we could not read (the run of 2 Nov: 3 of 14)", () => {
    const b = new CircuitBreaker();
    for (let i = 0; i < 11; i++) b.record(true);
    for (let i = 0; i < 3; i++) b.record(false, false, true);
    expect(b.openReason).toBeNull();
  });
  it("stops when most responses are unreadable (Kaspi changed its format)", () => {
    const b = new CircuitBreaker();
    for (let i = 0; i < 8; i++) b.record(true);
    for (let i = 0; i < 12; i++) b.record(false, false, true);
    expect(b.openReason).toMatch(/unreadable share/);
  });
});

describe("CityBreaker", () => {
  it("stops city checks after 5 failures that are most of them, not before", () => {
    const b = new CityBreaker();
    for (let i = 0; i < 4; i++) b.record(false);
    expect(b.stopped).toBe(false);
    b.record(false);
    expect(b.stopped).toBe(true);
  });
  it("keeps going when failures are a minority", () => {
    const b = new CityBreaker();
    for (let i = 0; i < 10; i++) b.record(true);
    for (let i = 0; i < 6; i++) b.record(false);
    expect(b.stopped).toBe(false);
  });
});

describe("retryAfterTime", () => {
  const at = new Date("2026-12-23T10:31:00Z");
  it("a 429 with Retry-After within the limit: come back then", () => {
    expect(retryAfterTime("blocked: 1 response(s) were 403/429 (first: Error: Sulpak answered 429 for u, retry-after 3600 s)", at, 21600))
      .toEqual(new Date("2026-12-23T11:31:00Z"));
  });
  it("a 403, a 429 without Retry-After, or a wait over the limit: not today", () => {
    expect(retryAfterTime("blocked: 1 response(s) were 403/429 (first: Error: Sulpak answered 403 for u)", at, 21600)).toBeNull();
    expect(retryAfterTime("blocked: 1 response(s) were 403/429 (first: Error: Sulpak answered 429 for u)", at, 21600)).toBeNull();
    expect(retryAfterTime("blocked: 1 response(s) were 403/429 (first: Error: Sulpak answered 429 for u, retry-after 86400 s)", at, 21600)).toBeNull();
    expect(retryAfterTime("blocked: 1 response(s) were 403/429", at, 21600)).toBeNull();
  });
});
