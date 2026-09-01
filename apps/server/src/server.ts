import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";

import { Pool } from "pg";

import { loadConfig, type ServerConfig } from "./config.js";
import { createApp } from "./http/create-app.js";
import {
  DEVELOPMENT_SESSION_COOKIE_NAME,
  SECURE_SESSION_COOKIE,
  type SessionCookieOptions,
} from "./http/security.js";
import { applyMigrations } from "./persistence/migrate.js";
import { PostgresStore } from "./persistence/postgres-store.js";
import { cleanupExpiredData } from "./persistence/retention.js";
import {
  createSocketServer,
  type FalseQuorumSocketRuntime,
} from "./realtime/create-socket-server.js";
import { GameCommandService } from "./services/game-command-service.js";
import { GameQueue } from "./services/game-queue.js";
import { RoomService } from "./services/room-service.js";
import { SessionService } from "./services/session-service.js";

export interface RunningServer {
  readonly httpServer: HttpServer;
  readonly runtime: FalseQuorumSocketRuntime;
  close(): Promise<void>;
}

export async function startServer(config: ServerConfig = loadConfig()): Promise<RunningServer> {
  const publicProtocol = new URL(config.publicAppUrl).protocol;
  if (config.nodeEnv === "production" && publicProtocol !== "https:") {
    throw new Error("Production PUBLIC_APP_URL must use HTTPS");
  }
  const sessionCookie: SessionCookieOptions =
    publicProtocol === "https:"
      ? SECURE_SESSION_COOKIE
      : { name: DEVELOPMENT_SESSION_COOKIE_NAME, secure: false };
  const pool = new Pool({
    connectionString: config.databaseUrl,
    max: config.databasePoolMax,
    idleTimeoutMillis: config.databaseIdleTimeoutMs,
    connectionTimeoutMillis: config.databaseConnectTimeoutMs,
  });
  await applyMigrations(pool);
  const store = new PostgresStore(pool);
  const sessions = new SessionService(store);
  const rooms = new RoomService(store, sessions);
  const commands = new GameCommandService(store, new GameQueue());
  const runtimeReference: { current?: FalseQuorumSocketRuntime } = {};
  const webDirectory = fileURLToPath(new URL("../../web/dist/", import.meta.url));
  const app = createApp({
    allowedOrigins: config.allowedOrigins,
    rooms,
    sessions,
    store,
    webDirectory,
    sessionCookie,
    readiness: async () => {
      try {
        await pool.query("SELECT 1");
        return true;
      } catch {
        return false;
      }
    },
    async onGameStarted(gameId) {
      await runtimeReference.current?.activateGame(gameId);
    },
    pauseGameTimer(gameId) {
      return runtimeReference.current?.pauseGame(gameId) ?? null;
    },
    resumeGameTimer(game, remainingMs) {
      runtimeReference.current?.resumeGame(game, remainingMs);
    },
    cancelGameTimer(gameId) {
      runtimeReference.current?.cancelGame(gameId);
    },
    async onGameChanged(gameId) {
      await runtimeReference.current?.broadcastGame(gameId);
    },
    async onRoomChanged(roomId) {
      await runtimeReference.current?.broadcastRoom(roomId);
    },
  });
  const httpServer = createHttpServer(app);
  const runtime = createSocketServer(httpServer, {
    allowedOrigins: config.allowedOrigins,
    store,
    sessions,
    commands,
    sessionCookieName: sessionCookie.name,
  });
  runtimeReference.current = runtime;
  let cleanupRunning = false;
  const runCleanup = async (): Promise<void> => {
    if (cleanupRunning) return;
    cleanupRunning = true;
    try {
      await cleanupExpiredData(pool, {
        lobbyRetentionHours: config.lobbyRetentionHours,
        gameRetentionDays: config.gameRetentionDays,
        maxGamesPerRoom: config.maxGamesPerRoom,
        batchSize: config.cleanupBatchSize,
      });
    } finally {
      cleanupRunning = false;
    }
  };
  const cleanupTimer = setInterval(
    () => void runCleanup().catch(() => undefined),
    config.cleanupIntervalMinutes * 60_000,
  );
  cleanupTimer.unref();
  void runCleanup().catch(() => undefined);

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(config.port, () => {
      httpServer.off("error", reject);
      resolve();
    });
  });

  return {
    httpServer,
    runtime,
    async close() {
      clearInterval(cleanupTimer);
      await runtime.close();
      await pool.end();
    },
  };
}

const entryPath = process.argv[1];
if (entryPath !== undefined && import.meta.url === pathToFileURL(entryPath).href) {
  void startServer().then((server) => {
    const shutdown = (): void => {
      void server.close().finally(() => {
        process.exitCode = 0;
      });
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  });
}
