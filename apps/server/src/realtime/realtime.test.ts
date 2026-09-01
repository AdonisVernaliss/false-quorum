import { createServer } from "node:http";

import type {
  ClientToServerEvents,
  ServerToClientEvents,
  SessionProjection,
} from "@false-quorum/protocol";
import { afterEach, describe, expect, test } from "vitest";
import { io as createClient, type Socket as ClientSocket } from "socket.io-client";
import { z } from "zod";

import { createMemoryStore } from "../domain/memory-store.js";
import { createApp } from "../http/create-app.js";
import { RoomService } from "../services/room-service.js";
import { GameCommandService } from "../services/game-command-service.js";
import { GameQueue } from "../services/game-queue.js";
import { SessionService } from "../services/session-service.js";
import { createSocketServer, type FalseQuorumSocketRuntime } from "./create-socket-server.js";
import { TimerScheduler } from "./timer-scheduler.js";

const openServers: ReturnType<typeof createServer>[] = [];
const openRuntimes: FalseQuorumSocketRuntime[] = [];
type TestClient = ClientSocket<ServerToClientEvents, ClientToServerEvents>;
const openClients: TestClient[] = [];

afterEach(async () => {
  for (const client of openClients.splice(0)) client.disconnect();
  await Promise.all(openRuntimes.splice(0).map((runtime) => runtime.close()));
  await Promise.all(
    openServers.splice(0).map((server) =>
      server.listening
        ? new Promise<void>((resolve, reject) => {
            server.close((error) => (error === undefined ? resolve() : reject(error)));
          })
        : Promise.resolve(),
    ),
  );
});

async function listen(app: ReturnType<typeof createApp>): Promise<string> {
  const server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  openServers.push(server);
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Missing test address");
  return `http://127.0.0.1:${address.port}`;
}

async function connectClient(
  baseUrl: string,
  token: string,
  options: { readonly cookieName?: string; readonly origin?: string } = {},
) {
  const cookieName = options.cookieName ?? "__Host-fq-session";
  const origin = options.origin ?? "https://game.example";
  const client = createClient(baseUrl, {
    autoConnect: false,
    forceNew: true,
    transports: ["websocket"],
    extraHeaders: {
      Cookie: `${cookieName}=${token}`,
      Origin: origin,
    },
  }) as TestClient;
  openClients.push(client);
  const projection = new Promise<SessionProjection>((resolve) => {
    client.once("session:projection", resolve);
  });
  client.connect();
  return { client, projection: await projection };
}

describe("secure HTTP application", () => {
  test("creates a room with strict security headers and a host-only session cookie", async () => {
    const store = createMemoryStore();
    const sessions = new SessionService(store);
    const rooms = new RoomService(store, sessions);
    const baseUrl = await listen(
      createApp({ allowedOrigins: ["https://game.example"], rooms, sessions, store }),
    );

    const response = await fetch(`${baseUrl}/api/rooms`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://game.example" },
      body: JSON.stringify({
        protocolVersion: 2,
        displayName: "Mara",
        mode: "classic",
        seatCount: 6,
      }),
    });

    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(response.headers.get("permissions-policy")).toContain("camera=()");
    expect(response.headers.get("set-cookie")).toMatch(
      /^__Host-fq-session=[^;]+; Path=\/; HttpOnly; Secure; SameSite=Strict/,
    );
    const responseBody = z
      .object({
        protocolVersion: z.literal(2),
        room: z.object({ code: z.string(), status: z.literal("lobby") }),
      })
      .parse(await response.json());
    expect(responseBody.room.code).toMatch(/^[A-Z2-9]{6}$/);
  });

  test("uses a non-prefixed session cookie for an explicit HTTP development origin", async () => {
    const store = createMemoryStore();
    const sessions = new SessionService(store);
    const rooms = new RoomService(store, sessions);
    const baseUrl = await listen(
      createApp({
        allowedOrigins: ["http://127.0.0.1:3000"],
        rooms,
        sessions,
        store,
        sessionCookie: { name: "fq-session", secure: false },
      }),
    );

    const response = await fetch(`${baseUrl}/api/rooms`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1:3000" },
      body: JSON.stringify({
        protocolVersion: 2,
        displayName: "Local Mara",
        mode: "classic",
        seatCount: 6,
      }),
    });

    expect(response.status).toBe(201);
    expect(response.headers.get("set-cookie")).toMatch(
      /^fq-session=[^;]+; Path=\/; HttpOnly; SameSite=Strict$/,
    );
  });

  test("rejects a mutation from an unlisted Origin and oversized JSON", async () => {
    const store = createMemoryStore();
    const sessions = new SessionService(store);
    const rooms = new RoomService(store, sessions);
    const baseUrl = await listen(
      createApp({ allowedOrigins: ["https://game.example"], rooms, sessions, store }),
    );

    const wrongOrigin = await fetch(`${baseUrl}/api/rooms`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://other.example" },
      body: JSON.stringify({
        protocolVersion: 2,
        displayName: "Mara",
        mode: "classic",
        seatCount: 6,
      }),
    });
    const oversized = await fetch(`${baseUrl}/api/rooms`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://game.example" },
      body: JSON.stringify({
        protocolVersion: 2,
        displayName: "x".repeat(20_000),
        mode: "classic",
        seatCount: 6,
      }),
    });

    expect(wrongOrigin.status).toBe(403);
    expect(oversized.status).toBe(413);
  });

  test("exposes no-store health without requiring an Origin", async () => {
    const store = createMemoryStore();
    const sessions = new SessionService(store);
    const rooms = new RoomService(store, sessions);
    const baseUrl = await listen(
      createApp({ allowedOrigins: ["https://game.example"], rooms, sessions, store }),
    );

    const response = await fetch(`${baseUrl}/health`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ status: "ok" });
  });

  test("does not mutate a game when the room code in a control URL is wrong", async () => {
    const origin = "https://game.example";
    const store = createMemoryStore();
    const sessions = new SessionService(store);
    const rooms = new RoomService(store, sessions);
    const host = await rooms.createRoom({
      displayName: "Host",
      mode: "classic",
      seatCount: 6,
    });
    await rooms.fillEmptySeats(host.sessionToken);
    await rooms.setReady(host.sessionToken, true);
    const started = await rooms.startGame(host.sessionToken);
    const baseUrl = await listen(createApp({ allowedOrigins: [origin], rooms, sessions, store }));

    const response = await fetch(`${baseUrl}/api/rooms/ABC234/pause`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `__Host-fq-session=${host.sessionToken}`,
        origin,
      },
      body: JSON.stringify({ protocolVersion: 2 }),
    });

    expect(response.status).toBe(404);
    expect(await store.getGame(started.game.gameId)).toMatchObject({
      lifecycleStatus: "running",
    });
  });
});

describe("TimerScheduler", () => {
  test("keeps one authoritative deadline and ignores a superseded callback", async () => {
    const callbacks: (() => void)[] = [];
    const cleared: unknown[] = [];
    const expiries: { readonly gameId: string; readonly revision: number }[] = [];
    const scheduler = new TimerScheduler({
      now: () => 1_000,
      setTimer(callback) {
        callbacks.push(callback);
        return callbacks.length;
      },
      clearTimer(handle) {
        cleared.push(handle);
      },
      onExpire(input) {
        expiries.push(input);
        return Promise.resolve();
      },
    });

    expect(scheduler.schedule("game-1", "night", 4)).toBe("1970-01-01T00:00:46.000Z");
    expect(scheduler.schedule("game-1", "voting", 5)).toBe("1970-01-01T00:00:46.000Z");
    expect(cleared).toEqual([1]);

    callbacks[0]?.();
    callbacks[1]?.();
    await Promise.resolve();

    expect(expiries).toEqual([{ gameId: "game-1", revision: 5 }]);
    expect(scheduler.getDeadline("game-1")).toBeNull();
  });

  test("preserves the remaining phase time across pause and resume", () => {
    let now = 1_000;
    const callbacks: (() => void)[] = [];
    const delays: number[] = [];
    const scheduler = new TimerScheduler({
      now: () => now,
      setTimer(callback, delay) {
        callbacks.push(callback);
        delays.push(delay);
        return callbacks.length;
      },
      clearTimer() {},
      onExpire() {
        return Promise.resolve();
      },
    });

    scheduler.schedule("game-1", "night", 4);
    now = 11_000;
    expect(scheduler.pause("game-1")).toBe(35_000);
    expect(scheduler.getDeadline("game-1")).toBeNull();
    expect(scheduler.resume("game-1", "night", 4, 35_000)).toBe("1970-01-01T00:00:46.000Z");
    expect(delays).toEqual([45_000, 35_000]);
  });
});

describe("authenticated Socket.IO", () => {
  test("synchronizes pause, resume, early finish, and a new game across the room", async () => {
    const origin = "https://game.example";
    const store = createMemoryStore();
    const sessions = new SessionService(store);
    const rooms = new RoomService(store, sessions);
    const commands = new GameCommandService(store, new GameQueue());
    const host = await rooms.createRoom({
      displayName: "Host",
      mode: "classic",
      seatCount: 6,
    });
    const guest = await rooms.joinRoom({ roomCode: host.room.code, displayName: "Guest" });
    await rooms.fillEmptySeats(host.sessionToken);
    await rooms.setReady(host.sessionToken, true);
    await rooms.setReady(guest.sessionToken, true);
    const started = await rooms.startGame(host.sessionToken);

    const app = createApp({
      allowedOrigins: [origin],
      rooms,
      sessions,
      store,
      pauseGameTimer: (gameId) => runtime.pauseGame(gameId),
      resumeGameTimer: (game, remainingMs) => runtime.resumeGame(game, remainingMs),
      cancelGameTimer: (gameId) => runtime.cancelGame(gameId),
      onGameChanged: (gameId) => runtime.broadcastGame(gameId),
      onRoomChanged: (roomId) => runtime.broadcastRoom(roomId),
    });
    const server = createServer(app);
    const runtime = createSocketServer(server, {
      allowedOrigins: [origin],
      store,
      sessions,
      commands,
    });
    openRuntimes.push(runtime);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    openServers.push(server);
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("Missing test address");
    const baseUrl = `http://127.0.0.1:${address.port}`;
    await runtime.activateGame(started.game.gameId);

    const [hostClient, guestClient] = await Promise.all([
      connectClient(baseUrl, host.sessionToken, { origin }),
      connectClient(baseUrl, guest.sessionToken, { origin }),
    ]);
    expect(hostClient.projection.game).toMatchObject({ controlStatus: "running" });

    const control = async (action: string) =>
      fetch(`${baseUrl}/api/rooms/${host.room.code}/${action}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `__Host-fq-session=${host.sessionToken}`,
          origin,
        },
        body: JSON.stringify({ protocolVersion: 2 }),
      });

    const pausedProjection = new Promise<SessionProjection["game"]>((resolve) => {
      guestClient.client.once("game:projection", resolve);
    });
    expect((await control("pause")).status).toBe(200);
    await expect(pausedProjection).resolves.toMatchObject({
      controlStatus: "paused",
      phaseEndsAt: null,
      allowedCommands: [],
    });

    const resumedProjection = new Promise<SessionProjection["game"]>((resolve) => {
      guestClient.client.once("game:projection", resolve);
    });
    expect((await control("resume")).status).toBe(200);
    await expect(resumedProjection).resolves.toMatchObject({ controlStatus: "running" });

    const finishedProjection = new Promise<SessionProjection["game"]>((resolve) => {
      guestClient.client.once("game:projection", resolve);
    });
    expect((await control("finish")).status).toBe(200);
    await expect(finishedProjection).resolves.toMatchObject({
      controlStatus: "aborted",
      allowedCommands: [],
    });

    const resetProjection = new Promise<SessionProjection>((resolve) => {
      guestClient.client.once("session:projection", resolve);
    });
    expect((await control("new-game")).status).toBe(200);
    await expect(resetProjection).resolves.toMatchObject({
      room: { code: host.room.code, status: "lobby", gameId: null },
      game: null,
      messages: [],
    });
  });

  test("connects two independent HTTP development sessions to the same lobby", async () => {
    const origin = "http://127.0.0.1:3000";
    const store = createMemoryStore();
    const sessions = new SessionService(store);
    const rooms = new RoomService(store, sessions);
    const commands = new GameCommandService(store, new GameQueue());
    const app = createApp({
      allowedOrigins: [origin],
      rooms,
      sessions,
      store,
      sessionCookie: { name: "fq-session", secure: false },
    });
    const server = createServer(app);
    const runtime = createSocketServer(server, {
      allowedOrigins: [origin],
      store,
      sessions,
      commands,
      sessionCookieName: "fq-session",
    });
    openRuntimes.push(runtime);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    openServers.push(server);
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("Missing test address");
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const createResponse = await fetch(`${baseUrl}/api/rooms`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        protocolVersion: 2,
        displayName: "Host",
        mode: "classic",
        seatCount: 6,
      }),
    });
    const createBody = z
      .object({ room: z.object({ code: z.string() }) })
      .parse(await createResponse.json());
    const hostCookie = createResponse.headers.get("set-cookie") ?? "";
    const hostToken = /^fq-session=([^;]+)/.exec(hostCookie)?.[1];
    if (hostToken === undefined) throw new Error("Missing host token");

    const joinResponse = await fetch(`${baseUrl}/api/rooms/join`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        protocolVersion: 2,
        displayName: "Guest",
        roomCode: createBody.room.code,
      }),
    });
    const guestCookie = joinResponse.headers.get("set-cookie") ?? "";
    const guestToken = /^fq-session=([^;]+)/.exec(guestCookie)?.[1];
    if (guestToken === undefined) throw new Error("Missing guest token");

    const [host, guest] = await Promise.all([
      connectClient(baseUrl, hostToken, { cookieName: "fq-session", origin }),
      connectClient(baseUrl, guestToken, { cookieName: "fq-session", origin }),
    ]);

    expect(host.projection.game).toBeNull();
    expect(guest.projection.game).toBeNull();
    expect(host.projection.playerId).not.toBe(guest.projection.playerId);
    expect(store.snapshot().rooms[0]?.members).toHaveLength(2);
  });

  test("replaces an old controller, reconnects the same seat, and deduplicates commands", async () => {
    const store = createMemoryStore();
    const sessions = new SessionService(store);
    const rooms = new RoomService(store, sessions);
    const commands = new GameCommandService(store, new GameQueue());
    const host = await rooms.createRoom({
      displayName: "Host",
      mode: "classic",
      seatCount: 6,
    });
    const members = [host];
    for (let seat = 2; seat <= 6; seat += 1) {
      members.push(
        await rooms.joinRoom({ roomCode: host.room.code, displayName: `Player ${seat}` }),
      );
    }
    for (const member of members) await rooms.setReady(member.sessionToken, true);
    const started = await rooms.startGame(host.sessionToken);

    const app = createApp({ allowedOrigins: ["https://game.example"], rooms, sessions, store });
    const server = createServer(app);
    const runtime = createSocketServer(server, {
      allowedOrigins: ["https://game.example"],
      store,
      sessions,
      commands,
    });
    openRuntimes.push(runtime);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    openServers.push(server);
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("Missing test address");
    const baseUrl = `http://127.0.0.1:${address.port}`;
    await runtime.activateGame(started.game.gameId);

    const firstHost = await connectClient(baseUrl, host.sessionToken);
    const replaced = new Promise<void>((resolve) =>
      firstHost.client.once("session:replaced", resolve),
    );
    const secondHost = await connectClient(baseUrl, host.sessionToken);
    await replaced;
    expect(secondHost.projection).toMatchObject({
      playerId: host.player.playerId,
      game: { revision: 0, self: { playerId: host.player.playerId } },
    });
    expect(firstHost.client.connected).toBe(false);

    const earlyChatId = "018f6f4e-7b1b-7a6d-8f9e-44e55f20c240";
    const earlyChatAck = await secondHost.client.emitWithAck("chat:send", {
      protocolVersion: 2,
      commandId: earlyChatId,
      gameId: started.game.gameId,
      message: "This must not be published yet.",
    });
    expect(earlyChatAck).toEqual({
      accepted: false,
      commandId: earlyChatId,
      code: "COMMAND_REJECTED",
      revision: 0,
    });
    expect(store.snapshot().chatMessages).toHaveLength(0);

    const secondMember = members[1];
    if (secondMember === undefined) throw new Error("Missing second member");
    const memberConnection = await connectClient(baseUrl, secondMember.sessionToken);
    const assignedHostRole = started.game.state.players.find(
      (player) => player.playerId === host.player.playerId,
    )?.roleId;
    const assignedMemberRole = started.game.state.players.find(
      (player) => player.playerId === secondMember.player.playerId,
    )?.roleId;
    expect(secondHost.projection.game?.privateRole?.roleId).toBe(assignedHostRole);
    expect(memberConnection.projection.game?.privateRole?.roleId).toBe(assignedMemberRole);

    const commandId = "018f6f4e-7b1b-7a6d-8f9e-44e55f20c241";
    const envelope = {
      protocolVersion: 2 as const,
      commandId,
      gameId: started.game.gameId,
      expectedRevision: 0,
      command: { type: "ACKNOWLEDGE_ROLE" as const },
    };
    const projectionUpdated = new Promise<number>((resolve) => {
      secondHost.client.once("game:projection", (projection) => resolve(projection.revision));
    });
    const firstAck = await secondHost.client.emitWithAck("game:command", envelope);
    const duplicateAck = await secondHost.client.emitWithAck("game:command", envelope);
    expect(firstAck).toEqual({ accepted: true, commandId, revision: 1 });
    expect(duplicateAck).toEqual(firstAck);
    await expect(projectionUpdated).resolves.toBe(1);

    const refreshedAfterConflict = new Promise<number>((resolve) => {
      secondHost.client.once("game:projection", (projection) => resolve(projection.revision));
    });
    const conflictAck = await secondHost.client.emitWithAck("game:command", {
      ...envelope,
      commandId: "018f6f4e-7b1b-7a6d-8f9e-44e55f20c243",
    });
    expect(conflictAck).toEqual({
      accepted: false,
      commandId: "018f6f4e-7b1b-7a6d-8f9e-44e55f20c243",
      code: "REVISION_CONFLICT",
      revision: 1,
    });
    await expect(refreshedAfterConflict).resolves.toBe(1);

    memberConnection.client.disconnect();
    const reconnected = await connectClient(baseUrl, secondMember.sessionToken);
    expect(reconnected.projection.playerId).toBe(secondMember.player.playerId);
    expect(reconnected.projection.game?.self.playerId).toBe(secondMember.player.playerId);

    const revealExpired = await commands.applySystemCommand(started.game.gameId, 1);
    if (!revealExpired.accepted) throw new Error("Expected role reveal expiry");
    const nightExpired = await commands.applySystemCommand(
      started.game.gameId,
      revealExpired.revision,
    );
    if (!nightExpired.accepted) throw new Error("Expected night expiry");
    await runtime.broadcastGame(started.game.gameId);

    const messageId = "018f6f4e-7b1b-7a6d-8f9e-44e55f20c242";
    const receivedMessage = new Promise<string>((resolve) => {
      secondHost.client.once("chat:message", (message) => resolve(message.body));
    });
    const chatAck = await reconnected.client.emitWithAck("chat:send", {
      protocolVersion: 2,
      commandId: messageId,
      gameId: started.game.gameId,
      message: "I have a quiet suspicion.",
    });
    expect(chatAck).toEqual({
      accepted: true,
      commandId: messageId,
      revision: nightExpired.revision,
    });
    await expect(receivedMessage).resolves.toBe("I have a quiet suspicion.");
    expect(store.snapshot().chatMessages).toHaveLength(1);

    runtime.timers.cancel(started.game.gameId);
    reconnected.client.disconnect();
    const afterChatReconnect = await connectClient(baseUrl, secondMember.sessionToken);
    expect(afterChatReconnect.projection.messages).toEqual([
      expect.objectContaining({ body: "I have a quiet suspicion." }),
    ]);
    expect(afterChatReconnect.projection.game?.phaseEndsAt).not.toBeNull();
  });
});
