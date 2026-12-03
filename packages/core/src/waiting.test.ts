import { describe, expect, it } from "vitest";
import { isDormant, isQuiet, lowerTargetOffer, waitingAskDue, type QuietTracking } from "./waiting";

const now = new Date("2026-12-03T10:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
const base: QuietTracking = { createdAt: daysAgo(40), lastSeenAt: daysAgo(35), keptAt: null, lastAlertAt: null, askedAt: null, canAsk: true };

describe("quiet trackings", () => {
  it("is quiet only after 30 days without any sign of life", () => {
    expect(isQuiet(base, now)).toBe(true);
    expect(isQuiet({ ...base, lastSeenAt: daysAgo(10) }, now)).toBe(false);
    expect(isQuiet({ ...base, lastAlertAt: daysAgo(5) }, now)).toBe(false);
    expect(isQuiet({ ...base, keptAt: daysAgo(29) }, now)).toBe(false);
    expect(isQuiet({ ...base, createdAt: daysAgo(20), lastSeenAt: null }, now)).toBe(false);
  });

  it("asks once, then not again for 60 days", () => {
    expect(waitingAskDue(base, now)).toBe(true);
    expect(waitingAskDue({ ...base, askedAt: daysAgo(20) }, now)).toBe(false);
    expect(waitingAskDue({ ...base, askedAt: daysAgo(61) }, now)).toBe(true);
    expect(waitingAskDue({ ...base, canAsk: false }, now)).toBe(false);
  });

  it("goes dormant without a channel, or 7 days after an unanswered ask", () => {
    expect(isDormant({ ...base, canAsk: false }, now)).toBe(true);
    expect(isDormant(base, now)).toBe(false); // not asked yet
    expect(isDormant({ ...base, askedAt: daysAgo(3) }, now)).toBe(false);
    expect(isDormant({ ...base, askedAt: daysAgo(8) }, now)).toBe(true);
    // An answer or a visit wakes it.
    expect(isDormant({ ...base, askedAt: daysAgo(8), keptAt: daysAgo(7) }, now)).toBe(false);
    expect(isDormant({ ...base, canAsk: false, lastSeenAt: daysAgo(1) }, now)).toBe(false);
  });

  it("offers the 30-day low as a target only when it is above the target", () => {
    expect(lowerTargetOffer(100_000, 120_000)).toBe(120_000);
    expect(lowerTargetOffer(100_000, 100_000)).toBeNull();
    expect(lowerTargetOffer(100_000, null)).toBeNull();
    expect(lowerTargetOffer(null, 120_000)).toBeNull();
  });
});
