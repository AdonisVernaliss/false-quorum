import {
  roomCreateSchema,
  roomJoinSchema,
  roomReadySchema,
  roomStartSchema,
  PROTOCOL_VERSION,
} from "@false-quorum/protocol";
import express, { type Express, type Request } from "express";
import { resolve } from "node:path";

import type { FalseQuorumStore, GameSnapshot, RoomRecord } from "../domain/store.js";
import type { RoomService } from "../services/room-service.js";
import type { SessionService } from "../services/session-service.js";
import {
  exactOrigin,
  httpErrorHandler,
  parseCookie,
  securityHeaders,
  SECURE_SESSION_COOKIE,
  type SessionCookieOptions,
  rateLimit,
  setSessionCookie,
} from "./security.js";

export interface CreateAppDependencies {
  readonly allowedOrigins: readonly string[];
  readonly trustedProxies?: readonly string[];
  readonly rooms: RoomService;
  readonly sessions: SessionService;
  readonly store: FalseQuorumStore;
  readonly onGameStarted?: (gameId: string) => Promise<void>;
  readonly pauseGameTimer?: (gameId: string) => number | null;
  readonly resumeGameTimer?: (game: GameSnapshot, remainingMs: number | null) => void;
  readonly cancelGameTimer?: (gameId: string) => void;
  readonly onGameChanged?: (gameId: string) => Promise<void>;
  readonly onRoomChanged?: (roomId: string) => Promise<void>;
  readonly readiness?: () => Promise<boolean>;
  readonly webDirectory?: string;
  readonly sessionCookie?: SessionCookieOptions;
}

function publicRoom(room: RoomRecord) {
  return {
    roomId: room.roomId,
    code: room.code,
    hostPlayerId: room.hostPlayerId,
    mode: room.mode,
    seatCount: room.seatCount,
    status: room.status,
    gameId: room.gameId,
    members: room.members,
  };
}

function requireToken(request: Request, cookieName: string): string {
  const token = parseCookie(request, cookieName);
  if (token === null) throw new Error("UNAUTHORIZED");
  return token;
}

async function requireRoomToken(
  request: Request,
  cookieName: string,
  dependencies: Pick<CreateAppDependencies, "sessions" | "store">,
): Promise<string> {
  const token = requireToken(request, cookieName);
  const session = await dependencies.sessions.resumeSession(token);
  const room = await dependencies.store.getRoomById(session.roomId);
  if (room === null || room.code !== request.params.code) throw new Error("ROOM_UNAVAILABLE");
  return token;
}

export function createApp(dependencies: CreateAppDependencies): Express {
  const app = express();
  const sessionCookie = dependencies.sessionCookie ?? SECURE_SESSION_COOKIE;
  app.disable("x-powered-by");
  app.set("trust proxy", [...(dependencies.trustedProxies ?? [])]);
  app.use(securityHeaders());
  app.use(exactOrigin(dependencies.allowedOrigins));
  app.use(express.json({ limit: "16kb", strict: true }));
  const roomAttemptLimit = rateLimit({ maxAttempts: 20, windowMs: 60_000 });
  const controlAttemptLimit = rateLimit({ maxAttempts: 120, windowMs: 60_000 });

  app.get("/health", (_request, response) => {
    response.json({ status: "ok" });
  });
  app.get("/ready", async (_request, response) => {
    const ready = (await dependencies.readiness?.()) ?? true;
    response.status(ready ? 200 : 503).json({ status: ready ? "ready" : "unavailable" });
  });

  app.post("/api/rooms", roomAttemptLimit, async (request, response) => {
    const input = roomCreateSchema.parse(request.body);
    const access = await dependencies.rooms.createRoom({
      displayName: input.displayName,
      mode: input.mode,
      seatCount: input.seatCount,
      ...(input.password === undefined ? {} : { password: input.password }),
    });
    setSessionCookie(response, access.sessionToken, sessionCookie);
    response.status(201).json({ protocolVersion: PROTOCOL_VERSION, room: publicRoom(access.room) });
  });

  app.post("/api/rooms/join", roomAttemptLimit, async (request, response) => {
    const input = roomJoinSchema.parse(request.body);
    const access = await dependencies.rooms.joinRoom(
      input.password === undefined
        ? { roomCode: input.roomCode, displayName: input.displayName }
        : {
            roomCode: input.roomCode,
            displayName: input.displayName,
            password: input.password,
          },
    );
    setSessionCookie(response, access.sessionToken, sessionCookie);
    await dependencies.onRoomChanged?.(access.room.roomId);
    response.json({ protocolVersion: PROTOCOL_VERSION, room: publicRoom(access.room) });
  });

  app.post("/api/rooms/:code/ready", controlAttemptLimit, async (request, response) => {
    const input = roomReadySchema.parse(request.body);
    const token = await requireRoomToken(request, sessionCookie.name, dependencies);
    const updated = await dependencies.rooms.setReady(token, input.ready);
    await dependencies.onRoomChanged?.(updated.roomId);
    response.json({ protocolVersion: PROTOCOL_VERSION, room: publicRoom(updated) });
  });

  app.post("/api/rooms/:code/fill", controlAttemptLimit, async (request, response) => {
    roomStartSchema.parse(request.body);
    const token = await requireRoomToken(request, sessionCookie.name, dependencies);
    const updated = await dependencies.rooms.fillEmptySeats(token);
    await dependencies.onRoomChanged?.(updated.roomId);
    response.json({ protocolVersion: PROTOCOL_VERSION, room: publicRoom(updated) });
  });

  app.post("/api/rooms/:code/start", controlAttemptLimit, async (request, response) => {
    roomStartSchema.parse(request.body);
    const token = await requireRoomToken(request, sessionCookie.name, dependencies);
    const started = await dependencies.rooms.startGame(token);
    await dependencies.onGameStarted?.(started.game.gameId);
    response.json({
      protocolVersion: PROTOCOL_VERSION,
      room: publicRoom(started.room),
      gameId: started.game.gameId,
    });
  });

  app.post("/api/rooms/:code/pause", controlAttemptLimit, async (request, response) => {
    roomStartSchema.parse(request.body);
    const token = await requireRoomToken(request, sessionCookie.name, dependencies);
    const paused = await dependencies.rooms.pauseGame(token, dependencies.pauseGameTimer);
    await dependencies.onGameChanged?.(paused.game.gameId);
    response.json({ protocolVersion: PROTOCOL_VERSION, room: publicRoom(paused.room) });
  });

  app.post("/api/rooms/:code/resume", controlAttemptLimit, async (request, response) => {
    roomStartSchema.parse(request.body);
    const token = await requireRoomToken(request, sessionCookie.name, dependencies);
    const resumed = await dependencies.rooms.resumeGame(token, dependencies.resumeGameTimer);
    await dependencies.onGameChanged?.(resumed.game.gameId);
    response.json({ protocolVersion: PROTOCOL_VERSION, room: publicRoom(resumed.room) });
  });

  app.post("/api/rooms/:code/finish", controlAttemptLimit, async (request, response) => {
    roomStartSchema.parse(request.body);
    const token = await requireRoomToken(request, sessionCookie.name, dependencies);
    const finished = await dependencies.rooms.finishGame(token, dependencies.cancelGameTimer);
    await dependencies.onGameChanged?.(finished.game.gameId);
    response.json({ protocolVersion: PROTOCOL_VERSION, room: publicRoom(finished.room) });
  });

  app.post("/api/rooms/:code/new-game", controlAttemptLimit, async (request, response) => {
    roomStartSchema.parse(request.body);
    const token = await requireRoomToken(request, sessionCookie.name, dependencies);
    const reset = await dependencies.rooms.resetForNewGame(token);
    await dependencies.onRoomChanged?.(reset.roomId);
    response.json({ protocolVersion: PROTOCOL_VERSION, room: publicRoom(reset) });
  });

  app.get("/api/session", async (request, response) => {
    const session = await dependencies.sessions.resumeSession(
      requireToken(request, sessionCookie.name),
    );
    const room = await dependencies.store.getRoomById(session.roomId);
    if (room === null) throw new Error("ROOM_UNAVAILABLE");
    response.json({
      protocolVersion: PROTOCOL_VERSION,
      playerId: session.playerId,
      room: publicRoom(room),
    });
  });

  if (dependencies.webDirectory !== undefined) {
    app.use(express.static(dependencies.webDirectory, { index: false, maxAge: "1h" }));
    app.use((request, response, next) => {
      if (request.method === "GET" && !request.path.startsWith("/api/")) {
        response.sendFile(resolve(dependencies.webDirectory as string, "index.html"));
        return;
      }
      next();
    });
  }

  app.use(httpErrorHandler);
  return app;
}
