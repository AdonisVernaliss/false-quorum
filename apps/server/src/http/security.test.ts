import { describe, expect, test } from "vitest";

import { FixedWindowRateLimiter } from "./security.js";

describe("FixedWindowRateLimiter", () => {
  test("bounds unique clients and reclaims expired entries", () => {
    const limiter = new FixedWindowRateLimiter({
      maxAttempts: 2,
      windowMs: 1_000,
      maxClients: 2,
    });

    expect(limiter.allow("client-1", 0)).toBe(true);
    expect(limiter.allow("client-2", 0)).toBe(true);
    expect(limiter.allow("client-3", 0)).toBe(false);
    expect(limiter.allow("client-1", 0)).toBe(true);
    expect(limiter.allow("client-1", 0)).toBe(false);
    expect(limiter.allow("client-3", 1_000)).toBe(true);
  });
});
