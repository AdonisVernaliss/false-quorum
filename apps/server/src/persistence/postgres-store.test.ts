import { randomUUID } from "node:crypto";

import { createEngine } from "@false-quorum/engine";
import { classicMafiaV1, createClassicMafiaGame } from "@false-quorum/ruleset-mafia";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import type { GameRecord, RoomRecord } from "../domain/store.js";
import { RoomService } from "../services/room-service.js";
import { SessionService } from "../services/session-service.js";
import { applyMigrations } from "./migrate.js";
import { PostgresStore } from "./postgres-store.js";

const databaseUrl = process.env.DATABASE_URL;
const describeDatabase = databaseUrl === undefined ? describe.skip : describe;

describeDatabase("PostgresStore", () => {
  const pool = new Pool({ connectionString: databaseUrl });
  const store = new PostgresStore(pool);

  beforeAll(async () => {
    await applyMigrations(pool);
    await pool.query(
      "TRUNCATE chat_messages, game_events, game_commands, guest_sessions, room_memberships, games, rooms CASCADE",
    );
  });

  afterAll(async () => {
    await pool.end();
  });

  test("persists rooms, digest-only sessions, snapshots, ordered events, and command deduplication", async () => {
    const roomId = randomUUID();
    const playerIds = Array.from({ length: 6 }, () => randomUUID());
    const room: RoomRecord = {
      roomId,
      code: "QRM742",
      hostPlayerId: playerIds[0] ?? "",
      mode: "classic",
      seatCount: 6,
      status: "lobby",
      passwordHash: null,
      members: playerIds.map((playerId, seat) => ({
        playerId,
        displayName: `Player ${seat + 1}`,
        seat,
        ready: true,
        controller: "human",
      })),
      gameId: null,
    };
    await store.createRoom(room);
    await store.saveSession({
      tokenDigest: "a".repeat(64),
      playerId: playerIds[0] ?? "",
      roomId,
      createdAt: new Date(0).toISOString(),
    });
    expect(await store.getRoomByCode("QRM742")).toEqual(room);
    expect(await store.getSessionByDigest("a".repeat(64))).toMatchObject({ roomId });

    const gameId = randomUUID();
    const state = createClassicMafiaGame({ gameId, playerIds, seed: "postgres-17" });
    const game: GameRecord = {
      gameId,
      roomId,
      initialState: state,
      state,
      events: [],
    };
    await store.createGame(game);
    const message = {
      messageId: randomUUID(),
      gameId,
      playerId: playerIds[0] ?? "",
      body: "Persisted discussion",
      createdAt: new Date(1_000).toISOString(),
    };
    expect(await store.saveChatMessage(message)).toBe(true);
    expect(await store.saveChatMessage(message)).toBe(false);
    expect(await store.listChatMessages(gameId)).toEqual([message]);

    const engine = createEngine(classicMafiaV1);
    const commandId = randomUUID();
    const process = () =>
      store.processGameCommand(gameId, commandId, (current) => {
        const result = engine.applyCommand(
          current.state,
          { kind: "player", playerId: playerIds[0] ?? "" },
          { type: "ACKNOWLEDGE_ROLE" },
        );
        if (!result.accepted) throw new Error(result.code);
        return {
          result: {
            accepted: true,
            code: null,
            revision: result.state.revision,
            events: result.events,
          },
          state: result.state,
          events: result.events,
        };
      });

    expect(await process()).toMatchObject({ accepted: true, revision: 1, duplicate: false });
    expect(await process()).toMatchObject({ accepted: true, revision: 1, duplicate: true });
    expect(await store.getGame(gameId)).toMatchObject({
      state: { revision: 1 },
      events: [{ revision: 1, type: "RoleAcknowledged" }],
    });
  });

  test("rolls back a failed command mutation without changing revision or events", async () => {
    const room = await store.getRoomByCode("QRM742");
    if (room === null) throw new Error("Missing fixture room");
    const gameId = randomUUID();
    const playerIds = room.members.map((member) => member.playerId);
    const state = createClassicMafiaGame({ gameId, playerIds, seed: "rollback-17" });
    await store.createGame({
      gameId,
      roomId: room.roomId,
      initialState: state,
      state,
      events: [],
    });

    await expect(
      store.processGameCommand(gameId, randomUUID(), () => {
        throw new Error("forced rollback");
      }),
    ).rejects.toThrow("forced rollback");
    expect(await store.getGame(gameId)).toMatchObject({ state: { revision: 0 }, events: [] });
  });

  test("preserves every player when five joins arrive concurrently", async () => {
    const sessions = new SessionService(store);
    const rooms = new RoomService(store, sessions);
    const host = await rooms.createRoom({
      displayName: "Concurrent Host",
      mode: "classic",
      seatCount: 6,
    });

    const joined = await Promise.all(
      ["One", "Two", "Three", "Four", "Five"].map((displayName) =>
        rooms.joinRoom({ roomCode: host.room.code, displayName }),
      ),
    );
    const persisted = await store.getRoomById(host.room.roomId);

    expect(joined.map((access) => access.player.seat).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(persisted?.members.map((member) => member.displayName).sort()).toEqual([
      "Concurrent Host",
      "Five",
      "Four",
      "One",
      "Three",
      "Two",
    ]);
  });

  test("preserves every ready flag when players update concurrently", async () => {
    const sessions = new SessionService(store);
    const rooms = new RoomService(store, sessions);
    const host = await rooms.createRoom({
      displayName: "Ready Host",
      mode: "classic",
      seatCount: 6,
    });
    const players = [host];
    for (const displayName of ["Ready 2", "Ready 3", "Ready 4", "Ready 5", "Ready 6"]) {
      players.push(await rooms.joinRoom({ roomCode: host.room.code, displayName }));
    }

    await Promise.all(players.map((player) => rooms.setReady(player.sessionToken, true)));
    const persisted = await store.getRoomById(host.room.roomId);

    expect(persisted?.members).toHaveLength(6);
    expect(persisted?.members.every((member) => member.ready)).toBe(true);
  });
});
