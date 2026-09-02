import { randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

import { createMafiaGame, presetForMode, type MafiaMode } from "@false-quorum/ruleset-mafia";

import type {
  FalseQuorumStore,
  GameRecord,
  GameSnapshot,
  RoomMemberRecord,
  RoomRecord,
} from "../domain/store.js";
import type { SessionService } from "./session-service.js";

const scrypt = promisify(scryptCallback);
const ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export interface RoomAccess {
  readonly room: RoomRecord;
  readonly player: RoomMemberRecord;
  readonly sessionToken: string;
}

function createRoomCode(): string {
  const bytes = randomBytes(6);
  return [...bytes].map((byte) => ROOM_ALPHABET[byte % ROOM_ALPHABET.length]).join("");
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = (await scrypt(password, salt, 32)) as Buffer;
  return `${salt.toString("base64url")}.${derived.toString("base64url")}`;
}

async function passwordMatches(password: string, encoded: string): Promise<boolean> {
  const [saltText, expectedText] = encoded.split(".");
  if (saltText === undefined || expectedText === undefined) return false;
  const expected = Buffer.from(expectedText, "base64url");
  const actual = (await scrypt(
    password,
    Buffer.from(saltText, "base64url"),
    expected.length,
  )) as Buffer;
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export class RoomService {
  constructor(
    private readonly store: FalseQuorumStore,
    private readonly sessions: SessionService,
  ) {}

  async createRoom(input: {
    readonly displayName: string;
    readonly mode: MafiaMode;
    readonly seatCount: number;
    readonly password?: string;
  }) {
    presetForMode(input.mode, input.seatCount);
    const roomId = randomUUID();
    const playerId = randomUUID();
    const player: RoomMemberRecord = {
      playerId,
      displayName: input.displayName,
      seat: 0,
      ready: false,
      controller: "human",
    };
    const room: RoomRecord = {
      roomId,
      code: createRoomCode(),
      hostPlayerId: playerId,
      mode: input.mode,
      seatCount: input.seatCount,
      status: "lobby",
      passwordHash: input.password === undefined ? null : await hashPassword(input.password),
      members: [player],
      gameId: null,
    };
    await this.store.createRoom(room);
    const sessionToken = await this.sessions.issueSession(playerId, roomId);
    return { room, player, sessionToken } satisfies RoomAccess;
  }

  async joinRoom(input: {
    readonly roomCode: string;
    readonly displayName: string;
    readonly password?: string;
  }): Promise<RoomAccess> {
    const room = await this.store.getRoomByCode(input.roomCode);
    const passwordValid =
      room?.passwordHash === null ||
      (room?.passwordHash !== undefined &&
        input.password !== undefined &&
        (await passwordMatches(input.password, room.passwordHash)));
    if (
      room === null ||
      room.status !== "lobby" ||
      room.members.length >= room.seatCount ||
      !passwordValid
    ) {
      throw new Error("ROOM_UNAVAILABLE");
    }

    const playerId = randomUUID();
    const updated = await this.store.mutateRoom(room.roomId, (current) => {
      if (
        current.code !== input.roomCode ||
        current.status !== "lobby" ||
        current.members.length >= current.seatCount
      ) {
        throw new Error("ROOM_UNAVAILABLE");
      }
      const player: RoomMemberRecord = {
        playerId,
        displayName: input.displayName,
        seat: current.members.length,
        ready: false,
        controller: "human",
      };
      return { ...current, members: [...current.members, player] };
    });
    const player = updated.members.find((member) => member.playerId === playerId);
    if (player === undefined) throw new Error("ROOM_UNAVAILABLE");
    const sessionToken = await this.sessions.issueSession(player.playerId, room.roomId);
    return { room: updated, player, sessionToken };
  }

  async setReady(token: string, ready: boolean): Promise<RoomRecord> {
    const session = await this.sessions.resumeSession(token);
    return this.store.mutateRoom(session.roomId, (room) => {
      if (
        room.status !== "lobby" ||
        !room.members.some((member) => member.playerId === session.playerId)
      ) {
        throw new Error("ROOM_UNAVAILABLE");
      }
      return {
        ...room,
        members: room.members.map((member) =>
          member.playerId === session.playerId ? { ...member, ready } : member,
        ),
      };
    });
  }

  async fillEmptySeats(token: string): Promise<RoomRecord> {
    const session = await this.sessions.resumeSession(token);
    return this.store.mutateRoom(session.roomId, (room) => {
      if (room.hostPlayerId !== session.playerId) throw new Error("HOST_REQUIRED");
      if (room.status !== "lobby" || room.members.length >= room.seatCount) {
        throw new Error("ROOM_UNAVAILABLE");
      }
      const bots = Array.from(
        { length: room.seatCount - room.members.length },
        (_, index): RoomMemberRecord => {
          const seat = room.members.length + index;
          return {
            playerId: randomUUID(),
            displayName: `Bot ${String(seat + 1).padStart(2, "0")}`,
            seat,
            ready: true,
            controller: "bot",
          };
        },
      );
      return { ...room, members: [...room.members, ...bots] };
    });
  }

  async startGame(
    token: string,
  ): Promise<{ readonly room: RoomRecord; readonly game: GameRecord }> {
    const session = await this.sessions.resumeSession(token);
    return this.store.activateRoom(session.roomId, (room) => {
      if (room.hostPlayerId !== session.playerId) throw new Error("HOST_REQUIRED");
      if (
        room.status !== "lobby" ||
        room.members.length !== room.seatCount ||
        room.members.some((member) => !member.ready)
      ) {
        throw new Error("PLAYERS_NOT_READY");
      }

      const gameId = randomUUID();
      const state = createMafiaGame({
        gameId,
        mode: room.mode,
        playerIds: room.members.map((member) => member.playerId),
        seed: randomBytes(32).toString("hex"),
      });
      return {
        gameId,
        roomId: room.roomId,
        lifecycleStatus: "running",
        pauseRemainingMs: null,
        initialState: state,
        state,
        events: [],
      } satisfies GameRecord;
    });
  }

  async pauseGame(
    token: string,
    pauseTimer: (gameId: string) => number | null = () => null,
  ): Promise<{ readonly room: RoomRecord; readonly game: GameSnapshot }> {
    const context = await this.currentHostGame(token);
    if (context.game.lifecycleStatus !== "running" || context.game.state.status !== "active") {
      throw new Error("GAME_NOT_RUNNING");
    }
    const pauseRemainingMs = pauseTimer(context.game.gameId);
    const game = await this.store.updateGameLifecycle(context.game.gameId, (current) => {
      if (current.lifecycleStatus !== "running" || current.state.status !== "active") {
        throw new Error("GAME_NOT_RUNNING");
      }
      return { lifecycleStatus: "paused", pauseRemainingMs };
    });
    return { room: context.room, game };
  }

  async resumeGame(
    token: string,
    resumeTimer: (game: GameSnapshot, remainingMs: number | null) => void = () => undefined,
  ): Promise<{ readonly room: RoomRecord; readonly game: GameSnapshot }> {
    const context = await this.currentHostGame(token);
    if (context.game.lifecycleStatus !== "paused") throw new Error("GAME_NOT_PAUSED");
    const remainingMs = context.game.pauseRemainingMs;
    const game = await this.store.updateGameLifecycle(context.game.gameId, (current) => {
      if (current.lifecycleStatus !== "paused") throw new Error("GAME_NOT_PAUSED");
      return { lifecycleStatus: "running", pauseRemainingMs: null };
    });
    resumeTimer(game, remainingMs);
    return { room: context.room, game };
  }

  async finishGame(
    token: string,
    cancelTimer: (gameId: string) => void = () => undefined,
  ): Promise<{ readonly room: RoomRecord; readonly game: GameSnapshot }> {
    const context = await this.currentHostGame(token);
    if (context.game.lifecycleStatus !== "running" && context.game.lifecycleStatus !== "paused") {
      throw new Error("GAME_NOT_RUNNING");
    }
    cancelTimer(context.game.gameId);
    const game = await this.store.updateGameLifecycle(context.game.gameId, (current) => {
      if (current.lifecycleStatus !== "running" && current.lifecycleStatus !== "paused") {
        throw new Error("GAME_NOT_RUNNING");
      }
      return { lifecycleStatus: "aborted", pauseRemainingMs: null };
    });
    return { room: context.room, game };
  }

  async resetForNewGame(token: string): Promise<RoomRecord> {
    const session = await this.sessions.resumeSession(token);
    const current = await this.store.getRoomById(session.roomId);
    if (current === null) throw new Error("ROOM_UNAVAILABLE");
    if (current.hostPlayerId !== session.playerId) throw new Error("HOST_REQUIRED");
    if (current.gameId !== null) {
      const game = await this.store.getGameSnapshot(current.gameId);
      if (game?.lifecycleStatus !== "completed" && game?.lifecycleStatus !== "aborted") {
        throw new Error("GAME_NOT_FINISHED");
      }
    }
    return this.store.mutateRoom(current.roomId, (room) => {
      if (room.gameId !== current.gameId) throw new Error("GAME_NOT_FINISHED");
      const host = room.members.find((member) => member.playerId === room.hostPlayerId);
      if (host === undefined) throw new Error("ROOM_UNAVAILABLE");
      return {
        ...room,
        status: "lobby",
        gameId: null,
        members: [{ ...host, seat: 0, ready: false }],
      };
    });
  }

  private async currentHostGame(
    token: string,
  ): Promise<{ readonly room: RoomRecord; readonly game: GameSnapshot }> {
    const session = await this.sessions.resumeSession(token);
    const room = await this.store.getRoomById(session.roomId);
    if (room === null || room.gameId === null) throw new Error("ROOM_UNAVAILABLE");
    if (room.hostPlayerId !== session.playerId) throw new Error("HOST_REQUIRED");
    const game = await this.store.getGameSnapshot(room.gameId);
    if (game === null || game.roomId !== room.roomId) throw new Error("ROOM_UNAVAILABLE");
    return { room, game };
  }
}
