import { randomUUID } from "node:crypto";

import { createEngine } from "@false-quorum/engine";
import { classicMafiaV1, createClassicMafiaGame } from "@false-quorum/ruleset-mafia";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

import type { GameRecord, RoomRecord } from "../domain/store.js";
import { RoomService } from "../services/room-service.js";
import { SessionService } from "../services/session-service.js";
import { applyMigrations } from "./migrate.js";
import { PostgresStore } from "./postgres-store.js";
import { cleanupExpiredData } from "./retention.js";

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
      lifecycleStatus: "running",
      pauseRemainingMs: null,
      initialState: state,
      state,
      events: [],
    };
    await store.createGame(game);
    const queries = vi.spyOn(pool, "query");
    try {
      const snapshot = await store.getGameSnapshot(gameId);
      expect(snapshot).toMatchObject({
        gameId,
        state: { revision: 0 },
        lifecycleStatus: "running",
      });
      expect(snapshot).not.toHaveProperty("events");
      expect(snapshot).not.toHaveProperty("initialState");
      expect(queries).toHaveBeenCalledTimes(1);
      expect(queries.mock.calls[0]?.[0]).not.toMatch(/game_events|initial_snapshot/);
    } finally {
      queries.mockRestore();
    }
    await expect(
      store.updateGameLifecycle(gameId, () => ({
        lifecycleStatus: "paused",
        pauseRemainingMs: 12_500,
      })),
    ).resolves.toMatchObject({ lifecycleStatus: "paused", pauseRemainingMs: 12_500 });
    expect(await store.getGame(gameId)).toMatchObject({
      lifecycleStatus: "paused",
      pauseRemainingMs: 12_500,
    });
    await store.updateGameLifecycle(gameId, () => ({
      lifecycleStatus: "running",
      pauseRemainingMs: null,
    }));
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
      lifecycleStatus: "running",
      pauseRemainingMs: null,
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

  test("restores a legacy Mafia snapshot through the current ruleset", async () => {
    const room = await store.getRoomByCode("QRM742");
    if (room === null) throw new Error("Missing fixture room");
    const [mafiaId, doctorId, commissionerId, ...civilianIds] = room.members.map(
      (member) => member.playerId,
    );
    if (mafiaId === undefined || doctorId === undefined || commissionerId === undefined) {
      throw new Error("Missing fixture players");
    }

    const gameId = randomUUID();
    const legacyState = {
      gameId,
      rulesetId: "classic-mafia",
      rulesetVersion: "1.0.0",
      revision: 7,
      status: "active",
      phase: "night",
      round: 2,
      randomState: { algorithm: "mulberry32", value: 42 },
      players: [
        { playerId: mafiaId, seat: 0, roleId: "mafia", factionId: "mafia", abilityId: "kill" },
        {
          playerId: doctorId,
          seat: 1,
          roleId: "doctor",
          factionId: "town",
          abilityId: "protect",
          lastProtectedPlayerId: mafiaId,
        },
        {
          playerId: commissionerId,
          seat: 2,
          roleId: "commissioner",
          factionId: "town",
          abilityId: "investigate",
        },
        ...civilianIds.map((playerId, index) => ({
          playerId,
          seat: index + 3,
          roleId: "civilian",
          factionId: "town",
          abilityId: null,
        })),
      ].map((player) => ({
        ...player,
        alive: true,
        roleAcknowledged: true,
        lastProtectedPlayerId:
          "lastProtectedPlayerId" in player ? player.lastProtectedPlayerId : null,
      })),
      nightActions: {
        kill: { actorId: mafiaId, targetId: doctorId },
        protect: null,
        investigate: null,
      },
      nightSkips: [],
      investigations: {
        [commissionerId]: [{ round: 1, targetId: mafiaId, result: "MAFIA" }],
      },
      votes: {},
      winner: null,
    };

    await pool.query(
      `INSERT INTO games
        (game_id, room_id, ruleset_id, ruleset_version, status, current_revision,
         initial_snapshot, current_snapshot)
       VALUES ($1, $2, 'classic-mafia', '1.0.0', 'active', $3, $4, $4)`,
      [gameId, room.roomId, legacyState.revision, legacyState],
    );

    const restored = await store.getGame(gameId);
    if (restored === null) throw new Error("Missing restored game");
    expect(restored.state).toMatchObject({
      rulesetId: "mafia",
      rulesetVersion: "2.0.0",
      mode: "classic",
      nightActions: [{ abilityId: "kill", actorId: mafiaId, targetId: doctorId }],
      privateResults: {
        [commissionerId]: [
          { round: 1, abilityId: "investigate", targetId: mafiaId, result: "THREAT" },
        ],
      },
    });
    expect(
      restored.state.players.find((player) => player.playerId === doctorId)?.lastTargets,
    ).toEqual({ protect: mafiaId });

    const projection = createEngine(classicMafiaV1).projectForPlayer(
      restored.state,
      commissionerId,
    );
    expect(projection.privateResults).toEqual([
      { round: 1, abilityId: "investigate", targetId: mafiaId, result: "THREAT" },
    ]);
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

  test("atomically releases old seats and sessions when preparing a fresh lobby", async () => {
    const sessions = new SessionService(store);
    const rooms = new RoomService(store, sessions);
    const host = await rooms.createRoom({ displayName: "Host", mode: "classic", seatCount: 6 });
    const guest = await rooms.joinRoom({ roomCode: host.room.code, displayName: "Guest" });
    await rooms.fillEmptySeats(host.sessionToken);
    await rooms.setReady(host.sessionToken, true);
    await rooms.setReady(guest.sessionToken, true);
    const started = await rooms.startGame(host.sessionToken);
    await rooms.finishGame(host.sessionToken);
    await rooms.resetForNewGame(host.sessionToken);

    expect((await store.getRoomById(host.room.roomId))?.members).toEqual([
      { ...host.player, ready: false },
    ]);
    await expect(sessions.resumeSession(host.sessionToken)).resolves.toMatchObject({
      playerId: host.player.playerId,
    });
    await expect(sessions.resumeSession(guest.sessionToken)).rejects.toThrow("UNAUTHORIZED");
    await expect(sessions.issueSession(guest.player.playerId, host.room.roomId)).rejects.toThrow(
      "UNAUTHORIZED",
    );
    expect((await store.getGame(started.game.gameId))?.lifecycleStatus).toBe("aborted");
    const count = await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM guest_sessions WHERE room_id = $1",
      [host.room.roomId],
    );
    expect(count.rows[0]?.count).toBe("1");
  });

  test("prunes expired rematch history while preserving active, paused, and connected rooms", async () => {
    const sessions = new SessionService(store);
    const rooms = new RoomService(store, sessions);
    const makeGame = async () => {
      const host = await rooms.createRoom({ displayName: "Host", mode: "classic", seatCount: 6 });
      await rooms.fillEmptySeats(host.sessionToken);
      await rooms.setReady(host.sessionToken, true);
      const started = await rooms.startGame(host.sessionToken);
      return { host, ...started };
    };
    const reset = await makeGame();
    const active = await makeGame();
    const paused = await makeGame();
    const connected = await makeGame();
    await rooms.finishGame(reset.host.sessionToken);
    await rooms.resetForNewGame(reset.host.sessionToken);
    await rooms.pauseGame(paused.host.sessionToken);
    await rooms.finishGame(connected.host.sessionToken);
    const now = new Date();
    await pool.query("UPDATE rooms SET updated_at = $2 WHERE room_id = ANY($1::uuid[])", [
      [reset.room.roomId, active.room.roomId, paused.room.roomId, connected.room.roomId],
      new Date(now.getTime() - 31 * 24 * 60 * 60 * 1_000),
    ]);
    await pool.query(
      "UPDATE games SET updated_at = $2, created_at = $2 WHERE game_id = ANY($1::uuid[])",
      [
        [reset.game.gameId, active.game.gameId, paused.game.gameId, connected.game.gameId],
        new Date(now.getTime() - 31 * 24 * 60 * 60 * 1_000),
      ],
    );
    await store.touchRooms([connected.room.roomId], now);
    const result = await cleanupExpiredData(pool, {
      now,
      lobbyRetentionHours: 24,
      gameRetentionDays: 30,
      maxGamesPerRoom: 20,
      batchSize: 100,
    });
    expect(result.deletedRooms).toBe(1);
    for (const entry of [reset]) {
      expect(await store.getRoomById(entry.room.roomId)).toBeNull();
      expect(await store.getGame(entry.game.gameId)).toBeNull();
      await expect(sessions.resumeSession(entry.host.sessionToken)).rejects.toThrow("UNAUTHORIZED");
    }
    expect((await store.getGameSnapshot(active.game.gameId))?.lifecycleStatus).toBe("running");
    expect((await store.getGameSnapshot(paused.game.gameId))?.lifecycleStatus).toBe("paused");
    expect((await store.getGameSnapshot(connected.game.gameId))?.lifecycleStatus).toBe("aborted");
  });

  test("prunes stale unstarted rooms and caps completed history without touching recent rooms", async () => {
    const makeRoom = (code: string): RoomRecord => {
      const playerIds = Array.from({ length: 6 }, () => randomUUID());
      return {
        roomId: randomUUID(),
        code,
        hostPlayerId: playerIds[0] ?? "",
        mode: "classic",
        seatCount: 6,
        status: "lobby",
        passwordHash: null,
        members: playerIds.map((playerId, seat) => ({
          playerId,
          displayName: `Retention ${seat + 1}`,
          seat,
          ready: false,
          controller: "human",
        })),
        gameId: null,
      };
    };
    const stale = makeRoom("RTN242");
    const recent = makeRoom("RTN243");
    const history = makeRoom("RTN244");
    await store.createRoom(stale);
    await store.createRoom(recent);
    await store.createRoom(history);
    const now = new Date();
    await pool.query("UPDATE rooms SET updated_at = $2 WHERE room_id = $1", [
      stale.roomId,
      new Date(now.getTime() - 48 * 60 * 60 * 1_000),
    ]);

    for (const seed of ["history-1", "history-2", "history-3"]) {
      const gameId = randomUUID();
      const state = createClassicMafiaGame({
        gameId,
        playerIds: history.members.map((member) => member.playerId),
        seed,
      });
      await store.createGame({
        gameId,
        roomId: history.roomId,
        lifecycleStatus: "aborted",
        pauseRemainingMs: null,
        initialState: state,
        state,
        events: [],
      });
    }

    const result = await cleanupExpiredData(pool, {
      now,
      lobbyRetentionHours: 24,
      gameRetentionDays: 30,
      maxGamesPerRoom: 2,
      batchSize: 100,
    });

    expect(result.deletedRooms).toBe(1);
    expect(result.deletedGames).toBe(1);
    expect(await store.getRoomById(stale.roomId)).toBeNull();
    expect(await store.getRoomById(recent.roomId)).not.toBeNull();
    const historyCount = await pool.query<{ readonly count: string }>(
      "SELECT count(*)::text AS count FROM games WHERE room_id = $1",
      [history.roomId],
    );
    expect(historyCount.rows[0]?.count).toBe("2");
  });
});
