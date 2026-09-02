import { describe, expect, test } from "vitest";

import { createMemoryStore } from "../domain/memory-store.js";
import { GameCommandService } from "./game-command-service.js";
import { GameQueue } from "./game-queue.js";
import { RoomService } from "./room-service.js";
import { SessionService } from "./session-service.js";

function createHarness() {
  const store = createMemoryStore();
  const sessions = new SessionService(store);
  const rooms = new RoomService(store, sessions);
  const commands = new GameCommandService(store, new GameQueue());
  return { store, sessions, rooms, commands };
}

async function createFullHumanRoom() {
  const harness = createHarness();
  const host = await harness.rooms.createRoom({
    displayName: "Host",
    mode: "classic",
    seatCount: 6,
  });
  const members = [host];
  for (let seat = 2; seat <= 6; seat += 1) {
    members.push(
      await harness.rooms.joinRoom({
        roomCode: host.room.code,
        displayName: `Player ${seat}`,
      }),
    );
  }
  for (const member of members) {
    await harness.rooms.setReady(member.sessionToken, true);
  }
  return { ...harness, host, members };
}

type ControllableRooms = RoomService & {
  pauseGame(token: string): Promise<{ readonly game: { readonly lifecycleStatus: string } }>;
  resumeGame(token: string): Promise<{ readonly game: { readonly lifecycleStatus: string } }>;
  finishGame(token: string): Promise<{ readonly game: { readonly lifecycleStatus: string } }>;
  resetForNewGame(token: string): Promise<{ readonly status: string; readonly gameId: null }>;
};

describe("room and session services", () => {
  test("allocates the selected number of seats and stores only session token digests", async () => {
    const { rooms, sessions, store } = createHarness();
    const host = await rooms.createRoom({
      displayName: "Host",
      mode: "extended",
      seatCount: 8,
    });

    expect(await sessions.resumeSession(host.sessionToken)).toMatchObject({
      playerId: host.player.playerId,
      roomId: host.room.roomId,
    });
    expect(JSON.stringify(store.snapshot())).not.toContain(host.sessionToken);

    expect(host.room).toMatchObject({ mode: "extended", seatCount: 8 });
    for (let seat = 2; seat <= 8; seat += 1) {
      const joined = await rooms.joinRoom({
        roomCode: host.room.code,
        displayName: `Player ${seat}`,
      });
      expect(joined.player.seat).toBe(seat - 1);
    }

    await expect(
      rooms.joinRoom({ roomCode: host.room.code, displayName: "Ninth" }),
    ).rejects.toThrow("ROOM_UNAVAILABLE");
  });

  test("verifies an optional scrypt password without storing plaintext", async () => {
    const { rooms, store } = createHarness();
    const host = await rooms.createRoom({
      displayName: "Host",
      mode: "classic",
      seatCount: 6,
      password: "quiet-room",
    });

    await expect(
      rooms.joinRoom({
        roomCode: host.room.code,
        displayName: "Wrong",
        password: "wrong-room",
      }),
    ).rejects.toThrow("ROOM_UNAVAILABLE");
    await expect(
      rooms.joinRoom({
        roomCode: host.room.code,
        displayName: "Correct",
        password: "quiet-room",
      }),
    ).resolves.toBeDefined();
    expect(JSON.stringify(store.snapshot())).not.toContain("quiet-room");
  });

  test("allows only the host to fill every empty seat and start a solo room", async () => {
    const { rooms } = createHarness();
    const host = await rooms.createRoom({
      displayName: "Host",
      mode: "classic",
      seatCount: 6,
    });
    const guest = await rooms.joinRoom({ roomCode: host.room.code, displayName: "Guest" });

    await expect(rooms.fillEmptySeats(guest.sessionToken)).rejects.toThrow("HOST_REQUIRED");
    const filled = await rooms.fillEmptySeats(host.sessionToken);
    expect(filled.members.filter((member) => member.controller === "bot")).toHaveLength(4);
    expect(filled.members).toHaveLength(6);

    await rooms.setReady(host.sessionToken, true);
    await rooms.setReady(guest.sessionToken, true);
    await expect(rooms.startGame(guest.sessionToken)).rejects.toThrow("HOST_REQUIRED");
    await expect(rooms.startGame(host.sessionToken)).resolves.toMatchObject({
      room: { status: "active" },
      game: { state: { mode: "classic", phase: "role-reveal", revision: 0 } },
    });
  });

  test("fills a mixed ten-seat Extended room and starts the matching ruleset", async () => {
    const { rooms } = createHarness();
    const host = await rooms.createRoom({
      displayName: "Host",
      mode: "extended",
      seatCount: 10,
    });
    const second = await rooms.joinRoom({ roomCode: host.room.code, displayName: "Second" });
    const third = await rooms.joinRoom({ roomCode: host.room.code, displayName: "Third" });
    const filled = await rooms.fillEmptySeats(host.sessionToken);
    expect(filled.members.filter((member) => member.controller === "bot")).toHaveLength(7);
    for (const member of [host, second, third]) await rooms.setReady(member.sessionToken, true);

    const started = await rooms.startGame(host.sessionToken);
    expect(started.game.state).toMatchObject({ mode: "extended" });
    expect(started.game.state.players).toHaveLength(10);
    expect(started.game.state.players.some((player) => player.roleId === "bodyguard")).toBe(true);
  });

  test("creates exactly one game when the host starts concurrently", async () => {
    const { rooms, store, host } = await createFullHumanRoom();

    const results = await Promise.allSettled([
      rooms.startGame(host.sessionToken),
      rooms.startGame(host.sessionToken),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(store.snapshot().games).toHaveLength(1);
    expect(store.snapshot().rooms[0]).toMatchObject({ status: "active" });
  });

  test("lets only the host pause and resume the current game", async () => {
    const { rooms, store, host, members } = await createFullHumanRoom();
    await rooms.startGame(host.sessionToken);
    const controls = rooms as ControllableRooms;
    const guest = members[1];
    if (guest === undefined) throw new Error("Missing guest");

    await expect(controls.pauseGame(guest.sessionToken)).rejects.toThrow("HOST_REQUIRED");
    await expect(controls.pauseGame(host.sessionToken)).resolves.toMatchObject({
      game: { lifecycleStatus: "paused" },
    });
    expect(store.snapshot().games[0]).toMatchObject({ lifecycleStatus: "paused" });
    await expect(controls.pauseGame(host.sessionToken)).rejects.toThrow("GAME_NOT_RUNNING");

    await expect(controls.resumeGame(host.sessionToken)).resolves.toMatchObject({
      game: { lifecycleStatus: "running" },
    });
    expect(store.snapshot().games[0]).toMatchObject({ lifecycleStatus: "running" });
  });

  test("finishes a running game early and resets the same room for a new game", async () => {
    const { rooms, sessions, store, host, members } = await createFullHumanRoom();
    const started = await rooms.startGame(host.sessionToken);
    const controls = rooms as ControllableRooms;

    await expect(controls.resetForNewGame(host.sessionToken)).rejects.toThrow("GAME_NOT_FINISHED");
    await expect(controls.finishGame(host.sessionToken)).resolves.toMatchObject({
      game: { gameId: started.game.gameId, lifecycleStatus: "aborted" },
    });

    const reset = await controls.resetForNewGame(host.sessionToken);
    expect(reset).toMatchObject({
      roomId: host.room.roomId,
      code: host.room.code,
      status: "lobby",
      gameId: null,
    });
    expect(reset.members).toEqual([{ ...host.player, ready: false }]);
    expect(store.snapshot().sessions).toHaveLength(1);
    for (const member of members.slice(1)) {
      await expect(sessions.resumeSession(member.sessionToken)).rejects.toThrow("UNAUTHORIZED");
    }
    expect(store.snapshot().games).toHaveLength(1);
    expect(store.snapshot().games[0]).toMatchObject({ lifecycleStatus: "aborted" });

    await rooms.fillEmptySeats(host.sessionToken);
    await rooms.setReady(host.sessionToken, true);
    const restarted = await rooms.startGame(host.sessionToken);
    expect(restarted.game.gameId).not.toBe(started.game.gameId);
    expect(store.snapshot().games).toHaveLength(2);
  });

  test("clears an existing lobby without carrying over previous guest or automated seats", async () => {
    const { rooms, sessions, host, members } = await createFullHumanRoom();
    const guest = members[1];
    if (guest === undefined) throw new Error("Missing guest");
    await expect(rooms.resetForNewGame(guest.sessionToken)).rejects.toThrow("HOST_REQUIRED");
    const reset = await rooms.resetForNewGame(host.sessionToken);
    expect(reset.members).toEqual([{ ...host.player, ready: false }]);
    await expect(sessions.resumeSession(guest.sessionToken)).rejects.toThrow("UNAUTHORIZED");
    const rejoined = await rooms.joinRoom({ roomCode: reset.code, displayName: "Returning guest" });
    expect(rejoined.player.playerId).not.toBe(guest.player.playerId);
    expect(rejoined.player.seat).toBe(1);
    expect(rejoined.room.members).toHaveLength(2);
  });
});

describe("game command service", () => {
  test("rejects an old socket identity after the host releases its seat", async () => {
    const { commands, rooms, host, members, store } = await createFullHumanRoom();
    const started = await rooms.startGame(host.sessionToken);
    const guest = members[1];
    if (guest === undefined) throw new Error("Missing guest");
    await rooms.finishGame(host.sessionToken);
    await rooms.resetForNewGame(host.sessionToken);
    await expect(
      commands.applyPlayerCommand(guest.player.playerId, host.room.roomId, {
        commandId: "stale-controller",
        gameId: started.game.gameId,
        expectedRevision: 0,
        command: { type: "ACKNOWLEDGE_ROLE" },
      }),
    ).rejects.toThrow("UNAUTHORIZED");
    expect(store.snapshot().commands).toHaveLength(0);
  });

  test("rejects commands while paused and accepts them after the host resumes", async () => {
    const { commands, rooms, host } = await createFullHumanRoom();
    const started = await rooms.startGame(host.sessionToken);
    await rooms.pauseGame(host.sessionToken);

    await expect(
      commands.applyGameCommand(host.sessionToken, {
        commandId: "paused-command",
        gameId: started.game.gameId,
        expectedRevision: 0,
        command: { type: "ACKNOWLEDGE_ROLE" },
      }),
    ).resolves.toMatchObject({ accepted: false, code: "GAME_PAUSED", revision: 0 });

    await rooms.resumeGame(host.sessionToken);
    await expect(
      commands.applyGameCommand(host.sessionToken, {
        commandId: "resumed-command",
        gameId: started.game.gameId,
        expectedRevision: 0,
        command: { type: "ACKNOWLEDGE_ROLE" },
      }),
    ).resolves.toMatchObject({ accepted: true, revision: 1 });
  });

  test("deduplicates command IDs and rejects stale revisions", async () => {
    const { commands, rooms, host } = await createFullHumanRoom();
    const started = await rooms.startGame(host.sessionToken);
    const envelope = {
      commandId: "command-1",
      gameId: started.game.gameId,
      expectedRevision: 0,
      command: { type: "ACKNOWLEDGE_ROLE" as const },
    };

    const first = await commands.applyGameCommand(host.sessionToken, envelope);
    const duplicate = await commands.applyGameCommand(host.sessionToken, envelope);
    const stale = await commands.applyGameCommand(host.sessionToken, {
      ...envelope,
      commandId: "command-2",
    });

    expect(first).toMatchObject({ accepted: true, revision: 1, duplicate: false });
    expect(duplicate).toEqual({ ...first, duplicate: true });
    expect(stale).toMatchObject({
      accepted: false,
      code: "REVISION_CONFLICT",
      revision: 1,
    });
  });

  test("serializes concurrent commands for the same game", async () => {
    const { commands, rooms, host, members } = await createFullHumanRoom();
    const started = await rooms.startGame(host.sessionToken);

    const results = await Promise.all([
      commands.applyGameCommand(host.sessionToken, {
        commandId: "command-1",
        gameId: started.game.gameId,
        expectedRevision: 0,
        command: { type: "ACKNOWLEDGE_ROLE" },
      }),
      commands.applyGameCommand(members[1]?.sessionToken ?? "", {
        commandId: "command-2",
        gameId: started.game.gameId,
        expectedRevision: 0,
        command: { type: "ACKNOWLEDGE_ROLE" },
      }),
    ]);

    expect(results.filter((result) => result.accepted)).toHaveLength(1);
    expect(results.filter((result) => result.code === "REVISION_CONFLICT")).toHaveLength(1);
  });
});
