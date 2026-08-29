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
  const host = await harness.rooms.createRoom({ displayName: "Host" });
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

describe("room and session services", () => {
  test("allocates exactly six seats and stores only session token digests", async () => {
    const { rooms, sessions, store } = createHarness();
    const host = await rooms.createRoom({ displayName: "Host" });

    expect(await sessions.resumeSession(host.sessionToken)).toMatchObject({
      playerId: host.player.playerId,
      roomId: host.room.roomId,
    });
    expect(JSON.stringify(store.snapshot())).not.toContain(host.sessionToken);

    for (let seat = 2; seat <= 6; seat += 1) {
      const joined = await rooms.joinRoom({
        roomCode: host.room.code,
        displayName: `Player ${seat}`,
      });
      expect(joined.player.seat).toBe(seat - 1);
    }

    await expect(
      rooms.joinRoom({ roomCode: host.room.code, displayName: "Seventh" }),
    ).rejects.toThrow("ROOM_UNAVAILABLE");
  });

  test("verifies an optional scrypt password without storing plaintext", async () => {
    const { rooms, store } = createHarness();
    const host = await rooms.createRoom({ displayName: "Host", password: "quiet-room" });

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

  test("allows only the host to fill one bot seat and start a ready room", async () => {
    const { rooms } = createHarness();
    const host = await rooms.createRoom({ displayName: "Host" });
    const members = [host];
    for (let seat = 2; seat <= 5; seat += 1) {
      members.push(
        await rooms.joinRoom({ roomCode: host.room.code, displayName: `Player ${seat}` }),
      );
    }

    await expect(rooms.fillOneBotSeat(members[1]?.sessionToken ?? "")).rejects.toThrow(
      "HOST_REQUIRED",
    );
    const filled = await rooms.fillOneBotSeat(host.sessionToken);
    expect(filled.members.filter((member) => member.controller === "bot")).toHaveLength(1);

    for (const member of members) await rooms.setReady(member.sessionToken, true);
    await expect(rooms.startGame(members[1]?.sessionToken ?? "")).rejects.toThrow("HOST_REQUIRED");
    await expect(rooms.startGame(host.sessionToken)).resolves.toMatchObject({
      room: { status: "active" },
      game: { state: { phase: "role-reveal", revision: 0 } },
    });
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
});

describe("game command service", () => {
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
