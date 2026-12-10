import { describe, expect, it } from "vitest";
import { rateLimitMessage, timeUntil } from "./LiveCheckButton";

const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
const inSeconds = (s: number) => Math.floor((NOW + s * 1000) / 1000);

describe("plain-English rate-limit reset time", () => {
  it("says how long to wait, not a UTC timestamp", () => {
    expect(timeUntil(inSeconds(24 * 60), NOW)).toBe("in about 24 minutes");
    expect(timeUntil(inSeconds(24 * 60 - 20), NOW)).toBe("in about 24 minutes");
    expect(timeUntil(inSeconds(2 * 60), NOW)).toBe("in about 2 minutes");
    expect(timeUntil(inSeconds(60), NOW)).toBe("in less than a minute");
    expect(timeUntil(inSeconds(5), NOW)).toBe("in less than a minute");
    expect(timeUntil(inSeconds(3 * 3600), NOW)).toBe("in about 3 hours");
  });

  it("says shortly when the time is missing or already passed", () => {
    expect(timeUntil(null, NOW)).toBe("shortly");
    expect(timeUntil(inSeconds(-30), NOW)).toBe("shortly");
    expect(timeUntil(Number.NaN, NOW)).toBe("shortly");
  });

  it("accepts reset times in milliseconds too", () => {
    expect(timeUntil(NOW + 24 * 60_000, NOW)).toBe("in about 24 minutes");
  });

  it("builds the full message for each limit", () => {
    expect(rateLimitMessage("client", inSeconds(24 * 60), NOW)).toBe(
      "You reached the live check limit. Try again in about 24 minutes. Sample times are shown until then.",
    );
    expect(rateLimitMessage("global", null, NOW)).toMatch(/^Today's live check limit for all visitors was reached\. Try again shortly\./);
    expect(rateLimitMessage(null, inSeconds(30), NOW)).toContain("Try again in less than a minute.");
    expect(rateLimitMessage("client", inSeconds(24 * 60), NOW)).not.toMatch(/UTC/);
  });
});
