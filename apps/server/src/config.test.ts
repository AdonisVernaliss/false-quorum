import { describe, expect, test } from "vitest";

import { loadConfig } from "./config.js";

const requiredEnvironment = {
  DATABASE_URL: "postgresql://127.0.0.1:5432/false_quorum",
  SESSION_SECRET: "a-secure-session-secret-with-32-characters",
  PUBLIC_APP_URL: "https://game.example",
  ALLOWED_ORIGINS: "https://game.example",
};

describe("server configuration", () => {
  test("uses bounded production defaults for the database pool and retention", () => {
    expect(loadConfig(requiredEnvironment)).toMatchObject({
      databasePoolMax: 20,
      databaseIdleTimeoutMs: 30_000,
      databaseConnectTimeoutMs: 5_000,
      lobbyRetentionHours: 24,
      gameRetentionDays: 30,
      maxGamesPerRoom: 20,
      cleanupIntervalMinutes: 360,
      cleanupBatchSize: 250,
    });
  });

  test("accepts safe deployment overrides and rejects an unbounded pool", () => {
    expect(
      loadConfig({
        ...requiredEnvironment,
        DB_POOL_MAX: "32",
        CLEANUP_BATCH_SIZE: "500",
      }),
    ).toMatchObject({ databasePoolMax: 32, cleanupBatchSize: 500 });
    expect(() => loadConfig({ ...requiredEnvironment, DB_POOL_MAX: "1000" })).toThrow();
  });

  test("accepts explicit trusted proxies but rejects trusting the entire internet", () => {
    expect(
      loadConfig({ ...requiredEnvironment, TRUSTED_PROXIES: "loopback,192.0.2.10/32" })
        .trustedProxies,
    ).toEqual(["loopback", "192.0.2.10/32"]);
    for (const value of ["true", "*", "0.0.0.0/0", "::/0"]) {
      expect(() => loadConfig({ ...requiredEnvironment, TRUSTED_PROXIES: value })).toThrow();
    }
  });
});
