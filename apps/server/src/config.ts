import { z } from "zod";
import { isIP } from "node:net";

const trustedProxySchema = z.string().refine((value) => {
  if (value === "loopback") return true;
  const [address, prefix, extra] = value.split("/");
  const version = isIP(address ?? "");
  return (
    version !== 0 &&
    extra === undefined &&
    (prefix === undefined ||
      (/^\d{1,3}$/.test(prefix) &&
        Number(prefix) > 0 &&
        Number(prefix) <= (version === 4 ? 32 : 128)))
  );
}, "Use an explicit proxy address or subnet, never a wildcard");

const environmentSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
    DATABASE_URL: z.string().min(1),
    SESSION_SECRET: z.string().min(32),
    PUBLIC_APP_URL: z.url(),
    ALLOWED_ORIGINS: z.string().min(1),
    TRUSTED_PROXIES: z
      .string()
      .default("")
      .transform((value) =>
        value
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean),
      )
      .pipe(z.array(trustedProxySchema)),
    DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(20),
    DB_IDLE_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(300_000).default(30_000),
    DB_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(5_000),
    LOBBY_RETENTION_HOURS: z.coerce.number().int().min(1).max(720).default(24),
    GAME_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    MAX_GAMES_PER_ROOM: z.coerce.number().int().min(1).max(100).default(20),
    CLEANUP_INTERVAL_MINUTES: z.coerce.number().int().min(5).max(1_440).default(360),
    CLEANUP_BATCH_SIZE: z.coerce.number().int().min(10).max(1_000).default(250),
  })
  .transform((environment) => ({
    nodeEnv: environment.NODE_ENV,
    port: environment.PORT,
    databaseUrl: environment.DATABASE_URL,
    sessionSecret: environment.SESSION_SECRET,
    publicAppUrl: environment.PUBLIC_APP_URL,
    allowedOrigins: environment.ALLOWED_ORIGINS.split(",").map((origin) =>
      z.url().parse(origin.trim()),
    ),
    trustedProxies: environment.TRUSTED_PROXIES,
    databasePoolMax: environment.DB_POOL_MAX,
    databaseIdleTimeoutMs: environment.DB_IDLE_TIMEOUT_MS,
    databaseConnectTimeoutMs: environment.DB_CONNECT_TIMEOUT_MS,
    lobbyRetentionHours: environment.LOBBY_RETENTION_HOURS,
    gameRetentionDays: environment.GAME_RETENTION_DAYS,
    maxGamesPerRoom: environment.MAX_GAMES_PER_ROOM,
    cleanupIntervalMinutes: environment.CLEANUP_INTERVAL_MINUTES,
    cleanupBatchSize: environment.CLEANUP_BATCH_SIZE,
  }));

export type ServerConfig = z.infer<typeof environmentSchema>;

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): ServerConfig {
  return environmentSchema.parse(environment);
}
