import { randomUUID } from "node:crypto";
import type { Server as HttpServer } from "node:http";

import { createFallbackBot, type BotController } from "@false-quorum/bots";
import { createEngine } from "@false-quorum/engine";
import {
  gameCommandEnvelopeSchema,
  chatMessageSchema,
  playerProjectionSchema,
  PROTOCOL_VERSION,
  type ClientToServerEvents,
  type CommandAck,
  type PlayerProjectionDto,
  type ServerToClientEvents,
  type SessionProjection,
} from "@false-quorum/protocol";
import {
  classicMafiaV1,
  type MafiaCommand,
  type PlayerProjection,
} from "@false-quorum/ruleset-mafia";
import { Server, type Socket } from "socket.io";

import type { FalseQuorumStore, GameRecord, RoomRecord } from "../domain/store.js";
import { FixedWindowRateLimiter, SECURE_SESSION_COOKIE } from "../http/security.js";
import type { GameCommandService } from "../services/game-command-service.js";
import type { SessionService } from "../services/session-service.js";
import { TimerScheduler, type TimerSchedulerDependencies } from "./timer-scheduler.js";

interface SocketData {
  playerId: string;
  roomId: string;
}

type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, object, SocketData>;

export interface SocketServerDependencies {
  readonly allowedOrigins: readonly string[];
  readonly store: FalseQuorumStore;
  readonly sessions: SessionService;
  readonly commands: GameCommandService;
  readonly sessionCookieName?: string;
  readonly timerOverrides?: Pick<TimerSchedulerDependencies, "now" | "setTimer" | "clearTimer">;
}

export interface FalseQuorumSocketRuntime {
  readonly io: Server<ClientToServerEvents, ServerToClientEvents, object, SocketData>;
  readonly timers: TimerScheduler;
  activateGame(gameId: string): Promise<void>;
  broadcastGame(gameId: string): Promise<void>;
  broadcastRoom(roomId: string): Promise<void>;
  pauseGame(gameId: string): number | null;
  resumeGame(game: GameRecord, remainingMs: number | null): void;
  cancelGame(gameId: string): void;
  close(): Promise<void>;
}

const engine = createEngine(classicMafiaV1);

function cookieValue(header: string | undefined, name: string): string | null {
  if (header === undefined) return null;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator >= 0 && part.slice(0, separator).trim() === name) {
      return decodeURIComponent(part.slice(separator + 1).trim());
    }
  }
  return null;
}

function roomChannel(roomId: string): string {
  return `room:${roomId}`;
}

function publicPlayer(room: RoomRecord, player: PlayerProjection["players"][number]) {
  const member = room.members.find((candidate) => candidate.playerId === player.playerId);
  if (member === undefined) throw new Error("Room membership invariant failed");
  return {
    ...player,
    displayName: member.displayName,
    connected: false,
    controller: member.controller,
  };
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
    members: room.members.map((member) => ({ ...member })),
  };
}

export function createSocketServer(
  httpServer: HttpServer,
  dependencies: SocketServerDependencies,
): FalseQuorumSocketRuntime {
  const allowedOrigins = new Set(dependencies.allowedOrigins);
  const sessionCookieName = dependencies.sessionCookieName ?? SECURE_SESSION_COOKIE.name;
  const activeControllers = new Map<string, string>();
  const botControllers = new Map<string, BotController<MafiaCommand, PlayerProjection>>();
  const scheduledPhases = new Map<string, string>();
  const commandRateLimit = new FixedWindowRateLimiter({
    maxAttempts: 60,
    windowMs: 60_000,
    maxClients: 50_000,
  });
  const chatRateLimit = new FixedWindowRateLimiter({
    maxAttempts: 30,
    windowMs: 60_000,
    maxClients: 50_000,
  });

  const io = new Server<ClientToServerEvents, ServerToClientEvents, object, SocketData>(
    httpServer,
    {
      serveClient: false,
      transports: ["websocket"],
      maxHttpBufferSize: 16 * 1024,
      cors: { origin: [...allowedOrigins], credentials: true },
    },
  );

  const timers = new TimerScheduler({
    ...dependencies.timerOverrides,
    async onExpire({ gameId, revision }) {
      const result = await dependencies.commands.applySystemCommand(gameId, revision);
      if (result.accepted) await afterStateChange(gameId);
    },
  });

  async function loadContext(gameId: string): Promise<{ game: GameRecord; room: RoomRecord }> {
    const game = await dependencies.store.getGame(gameId);
    if (game === null) throw new Error("GAME_NOT_FOUND");
    const room = await dependencies.store.getRoomById(game.roomId);
    if (room === null) throw new Error("ROOM_NOT_FOUND");
    return { game, room };
  }

  function projectionFor(
    game: GameRecord,
    room: RoomRecord,
    playerId: string,
  ): PlayerProjectionDto {
    const projection = engine.projectForPlayer(game.state, playerId);
    const players = projection.players.map((player) => ({
      ...publicPlayer(room, player),
      connected: activeControllers.has(player.playerId),
    }));
    const dto = {
      protocolVersion: PROTOCOL_VERSION,
      ...projection,
      controlStatus: game.lifecycleStatus,
      phaseEndsAt: game.lifecycleStatus === "running" ? timers.getDeadline(game.gameId) : null,
      phaseDurationSeconds:
        game.lifecycleStatus === "running" ? timers.getDurationSeconds(game.gameId) : null,
      self: players.find((player) => player.playerId === playerId),
      players,
      allowedCommands:
        game.lifecycleStatus === "running" ? engine.getAllowedCommands(game.state, playerId) : [],
    };
    return playerProjectionSchema.parse(dto);
  }

  async function sessionProjectionFor(data: SocketData): Promise<SessionProjection> {
    const room = await dependencies.store.getRoomById(data.roomId);
    if (room === null) throw new Error("ROOM_NOT_FOUND");
    const game = room.gameId === null ? null : await dependencies.store.getGame(room.gameId);
    if (game !== null) syncTimer(game);
    const messages =
      game === null
        ? []
        : (await dependencies.store.listChatMessages(game.gameId)).map((message) => ({
            ...message,
            displayName:
              room.members.find((member) => member.playerId === message.playerId)?.displayName ??
              "Unknown player",
          }));
    return {
      playerId: data.playerId,
      roomCode: room.code,
      room: publicRoom(room),
      game: game === null ? null : projectionFor(game, room, data.playerId),
      messages,
    };
  }

  async function emitSession(socket: GameSocket): Promise<void> {
    socket.emit("session:projection", await sessionProjectionFor(socket.data));
  }

  function syncTimer(game: GameRecord): void {
    if (game.lifecycleStatus !== "running") {
      timers.cancel(game.gameId);
      return;
    }
    const scheduledPhase = scheduledPhases.get(game.gameId);
    if (scheduledPhase === game.state.phase && timers.getDeadline(game.gameId) !== null) {
      timers.updateRevision(game.gameId, game.state.revision);
      return;
    }
    scheduledPhases.set(game.gameId, game.state.phase);
    timers.schedule(game.gameId, game.state.phase, game.state.revision);
  }

  async function broadcastGame(gameId: string): Promise<void> {
    const { game, room } = await loadContext(gameId);
    syncTimer(game);
    const sockets = await io.in(roomChannel(room.roomId)).fetchSockets();
    for (const socket of sockets) {
      socket.emit("game:projection", projectionFor(game, room, socket.data.playerId));
    }
  }

  async function broadcastRoom(roomId: string): Promise<void> {
    const sockets = await io.in(roomChannel(roomId)).fetchSockets();
    for (const socket of sockets) {
      socket.emit("session:projection", await sessionProjectionFor(socket.data));
    }
  }

  async function runBotTurns(gameId: string): Promise<void> {
    for (let turn = 0; turn < 64; turn += 1) {
      const { game, room } = await loadContext(gameId);
      if (game.state.status === "ended" || game.lifecycleStatus !== "running") return;
      const bot = room.members.find(
        (member) =>
          member.controller === "bot" &&
          engine.getAllowedCommands(game.state, member.playerId).length > 0,
      );
      if (bot === undefined) return;

      const allowedCommands = engine.getAllowedCommands(game.state, bot.playerId);
      const projection = engine.projectForPlayer(game.state, bot.playerId);
      const controllerKey = `${gameId}:${bot.playerId}`;
      let controller = botControllers.get(controllerKey);
      if (controller === undefined) {
        controller = createFallbackBot<MafiaCommand, PlayerProjection>(controllerKey);
        botControllers.set(controllerKey, controller);
      }
      const proposal = await controller.proposeTurn({ projection, allowedCommands });
      if (proposal.command === null) return;
      const result = await dependencies.commands.applyPlayerCommand(bot.playerId, room.roomId, {
        commandId: randomUUID(),
        gameId,
        expectedRevision: game.state.revision,
        command: proposal.command,
      });
      if (!result.accepted) return;
      const updated = await dependencies.store.getGame(gameId);
      if (updated === null) return;
      syncTimer(updated);
      await broadcastGame(gameId);
    }
  }

  async function afterStateChange(gameId: string): Promise<void> {
    const game = await dependencies.store.getGame(gameId);
    if (game === null) return;
    syncTimer(game);
    await broadcastGame(gameId);
    await runBotTurns(gameId);
  }

  io.use((socket, next) => {
    void (async () => {
      try {
        const origin = socket.handshake.headers.origin;
        if (origin === undefined || !allowedOrigins.has(origin)) {
          throw new Error("ORIGIN_NOT_ALLOWED");
        }
        const token = cookieValue(socket.handshake.headers.cookie, sessionCookieName);
        if (token === null) throw new Error("UNAUTHORIZED");
        const session = await dependencies.sessions.resumeSession(token);
        socket.data.playerId = session.playerId;
        socket.data.roomId = session.roomId;
        next();
      } catch {
        next(new Error("UNAUTHORIZED"));
      }
    })();
  });

  io.on("connection", (socket) => {
    const previousSocketId = activeControllers.get(socket.data.playerId);
    if (previousSocketId !== undefined && previousSocketId !== socket.id) {
      const previous = io.sockets.sockets.get(previousSocketId);
      previous?.emit("session:replaced");
      previous?.disconnect(true);
    }
    activeControllers.set(socket.data.playerId, socket.id);
    void socket.join(roomChannel(socket.data.roomId));
    void emitSession(socket);

    socket.on("game:command", (rawEnvelope, acknowledge) => {
      void (async () => {
        if (!commandRateLimit.allow(socket.data.playerId, Date.now())) {
          acknowledge({
            accepted: false,
            commandId: null,
            code: "RATE_LIMITED",
            revision: null,
          });
          return;
        }
        const parsed = gameCommandEnvelopeSchema.safeParse(rawEnvelope);
        if (!parsed.success) {
          acknowledge({
            accepted: false,
            commandId: null,
            code: "INVALID_REQUEST",
            revision: null,
          });
          return;
        }
        try {
          const result = await dependencies.commands.applyPlayerCommand(
            socket.data.playerId,
            socket.data.roomId,
            parsed.data,
          );
          const acknowledgement: CommandAck = result.accepted
            ? {
                accepted: true,
                commandId: parsed.data.commandId,
                revision: result.revision,
              }
            : {
                accepted: false,
                commandId: parsed.data.commandId,
                code:
                  result.code === "REVISION_CONFLICT" ? "REVISION_CONFLICT" : "COMMAND_REJECTED",
                revision: result.revision,
              };
          acknowledge(acknowledgement);
          if (result.accepted && !result.duplicate) {
            await afterStateChange(parsed.data.gameId);
          } else if (result.code === "REVISION_CONFLICT") {
            const { game, room } = await loadContext(parsed.data.gameId);
            socket.emit("game:projection", projectionFor(game, room, socket.data.playerId));
          }
        } catch {
          acknowledge({
            accepted: false,
            commandId: parsed.data.commandId,
            code: "UNAUTHORIZED",
            revision: null,
          });
        }
      })();
    });

    socket.on("chat:send", (rawMessage, acknowledge) => {
      void (async () => {
        if (!chatRateLimit.allow(socket.data.playerId, Date.now())) {
          acknowledge({
            accepted: false,
            commandId: null,
            code: "RATE_LIMITED",
            revision: null,
          });
          return;
        }
        const parsed = chatMessageSchema.safeParse(rawMessage);
        if (!parsed.success) {
          acknowledge({
            accepted: false,
            commandId: null,
            code: "INVALID_REQUEST",
            revision: null,
          });
          return;
        }
        try {
          const { game, room } = await loadContext(parsed.data.gameId);
          const member = room.members.find(
            (candidate) => candidate.playerId === socket.data.playerId,
          );
          const player = game.state.players.find(
            (candidate) => candidate.playerId === socket.data.playerId,
          );
          if (
            game.roomId !== socket.data.roomId ||
            game.lifecycleStatus !== "running" ||
            game.state.phase !== "discussion" ||
            member === undefined ||
            player === undefined ||
            !player.alive
          ) {
            acknowledge({
              accepted: false,
              commandId: parsed.data.commandId,
              code: "COMMAND_REJECTED",
              revision: game.state.revision,
            });
            return;
          }
          const createdAt = new Date().toISOString();
          const inserted = await dependencies.store.saveChatMessage({
            messageId: parsed.data.commandId,
            gameId: game.gameId,
            playerId: player.playerId,
            body: parsed.data.message,
            createdAt,
          });
          acknowledge({
            accepted: true,
            commandId: parsed.data.commandId,
            revision: game.state.revision,
          });
          if (inserted) {
            io.to(roomChannel(room.roomId)).emit("chat:message", {
              messageId: parsed.data.commandId,
              gameId: game.gameId,
              playerId: player.playerId,
              displayName: member.displayName,
              body: parsed.data.message,
              createdAt,
            });
          }
        } catch {
          acknowledge({
            accepted: false,
            commandId: parsed.data.commandId,
            code: "UNAUTHORIZED",
            revision: null,
          });
        }
      })();
    });

    socket.on("disconnect", () => {
      if (activeControllers.get(socket.data.playerId) === socket.id) {
        activeControllers.delete(socket.data.playerId);
      }
    });
  });

  const runtime: FalseQuorumSocketRuntime = {
    io,
    timers,
    async activateGame(gameId) {
      await afterStateChange(gameId);
    },
    broadcastGame,
    broadcastRoom,
    pauseGame(gameId) {
      return timers.pause(gameId);
    },
    resumeGame(game, remainingMs) {
      scheduledPhases.set(game.gameId, game.state.phase);
      timers.resume(game.gameId, game.state.phase, game.state.revision, remainingMs);
    },
    cancelGame(gameId) {
      timers.cancel(gameId);
      scheduledPhases.delete(gameId);
      for (const key of botControllers.keys()) {
        if (key.startsWith(`${gameId}:`)) botControllers.delete(key);
      }
    },
    close() {
      timers.cancelAll();
      return new Promise((resolve) => {
        void io.close(() => resolve());
      });
    },
  };
  return runtime;
}
