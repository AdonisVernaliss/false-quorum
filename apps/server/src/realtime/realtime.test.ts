import { createServer } from "node:http";

import type {
  ClientToServerEvents,
  ServerToClientEvents,
  SessionProjection,
} from "@false-quorum/protocol";
import { afterEach, describe, expect, test, vi } from "vitest";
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

function deferred() {
  let resolve: () => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<void>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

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
  test.each([
    { proxies: [], expected: 429 },
    { proxies: ["loopback"], expected: 201 },
  ])(
    "separates client rate limits only behind explicitly trusted proxies: $proxies",
    async ({ proxies, expected }) => {
      const store = createMemoryStore();
      const sessions = new SessionService(store);
      const rooms = new RoomService(store, sessions);
      const origin = "https://game.example";
      const baseUrl = await listen(
        createApp({ allowedOrigins: [origin], trustedProxies: proxies, rooms, sessions, store }),
      );
      const create = (address: string) =>
        fetch(`${baseUrl}/api/rooms`, {
          method: "POST",
          headers: { origin, "content-type": "application/json", "x-forwarded-for": address },
          body: JSON.stringify({
            protocolVersion: 2,
            displayName: "Host",
            mode: "classic",
            seatCount: 6,
          }),
        });
      for (let attempt = 0; attempt < 20; attempt += 1)
        expect((await create(`198.51.100.${attempt + 1}, 203.0.113.10`)).status).toBe(201);
      expect((await create("198.51.100.100, 203.0.113.10")).status).toBe(429);
      expect((await create("203.0.113.11")).status).toBe(expected);
    },
  );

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
  test.each([false, true])(
    "contains timer failures and respects cancellation: %s",
    async (cancel) => {
      const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
      const callbacks: (() => void)[] = [];
      const failure = deferred();
      const onExpire = vi.fn().mockReturnValueOnce(failure.promise).mockResolvedValue(undefined);
      const scheduler = new TimerScheduler({
        setTimer(callback) {
          callbacks.push(callback);
          return callbacks.length;
        },
        clearTimer() {},
        onExpire,
      });
      scheduler.schedule("game-1", "night", 4);
      callbacks[0]?.();
      if (cancel) scheduler.cancelAll();
      failure.reject(new Error("Temporary failure"));
      await vi.waitFor(() => expect(warning).toHaveBeenCalledOnce());
      expect(callbacks).toHaveLength(cancel ? 1 : 2);
      if (!cancel) {
        callbacks[1]?.();
        await vi.waitFor(() => expect(onExpire).toHaveBeenCalledTimes(2));
      }
      warning.mockRestore();
    },
  );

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
  async function lobbyRuntime() {
    const store = createMemoryStore();
    const sessions = new SessionService(store);
    const rooms = new RoomService(store, sessions);
    const host = await rooms.createRoom({ displayName: "Host", mode: "classic", seatCount: 6 });
    const server = createServer();
    const commands = new GameCommandService(store, new GameQueue());
    const runtime = createSocketServer(server, {
      allowedOrigins: ["https://game.example"],
      store,
      sessions,
      commands,
    });
    openRuntimes.push(runtime);
    openServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("Missing test address");
    return {
      store,
      sessions,
      rooms,
      host,
      runtime,
      commands,
      baseUrl: `http://127.0.0.1:${address.port}`,
    };
  }

  test("cancels a pending bot turn when the host finishes and releases its seat", async () => {
    const { rooms, host, runtime, commands } = await lobbyRuntime();
    await rooms.fillEmptySeats(host.sessionToken);
    await rooms.setReady(host.sessionToken, true);
    const { game } = await rooms.startGame(host.sessionToken);
    const apply = commands.applyPlayerCommand.bind(commands);
    vi.spyOn(commands, "applyPlayerCommand").mockImplementationOnce(async (...args) => {
      await rooms.finishGame(host.sessionToken, (gameId) => runtime.cancelGame(gameId));
      await rooms.resetForNewGame(host.sessionToken);
      return apply(...args);
    });
    await expect(runtime.activateGame(game.gameId)).resolves.toBeUndefined();
    expect(runtime.timers.getDeadline(game.gameId)).toBeNull();
  });

  test("keeps room broadcasts ordered when an older roster read is delayed", async () => {
    const { store, rooms, host, runtime, baseUrl } = await lobbyRuntime();
    await rooms.joinRoom({ roomCode: host.room.code, displayName: "Guest" });
    const { client } = await connectClient(baseUrl, host.sessionToken);
    const counts: number[] = [];
    client.on("session:projection", (session) => counts.push(session.room.members.length));
    const readRoom = store.getRoomById.bind(store);
    const entered = deferred();
    const release = deferred();
    vi.spyOn(store, "getRoomById").mockImplementationOnce(async (roomId) => {
      const snapshot = await readRoom(roomId);
      entered.resolve();
      await release.promise;
      return snapshot;
    });
    const older = runtime.broadcastRoom(host.room.roomId);
    await entered.promise;
    await rooms.resetForNewGame(host.sessionToken);
    const newer = runtime.broadcastRoom(host.room.roomId);
    await new Promise((resolve) => setTimeout(resolve, 30));
    release.resolve();
    await Promise.all([older, newer]);
    await vi.waitFor(() => expect(counts).toHaveLength(2));
    expect(counts).toEqual([2, 1]);
  });

  test.each(["getRoomById", "getSessionByDigest"] as const)(
    "recovers a transient %s failure without releasing a valid seat",
    async (method) => {
      const { store, sessions, host, baseUrl } = await lobbyRuntime();
      vi.spyOn(store, method).mockRejectedValueOnce(new Error("Temporary database failure"));
      const client = createClient(baseUrl, {
        autoConnect: false,
        forceNew: true,
        transports: ["websocket"],
        reconnectionDelay: 10,
        reconnectionDelayMax: 10,
        extraHeaders: {
          Cookie: `__Host-fq-session=${host.sessionToken}`,
          Origin: "https://game.example",
        },
      }) as TestClient;
      openClients.push(client);
      const ended = vi.fn();
      const projections: SessionProjection[] = [];
      client.on("session:ended", ended);
      client.on("session:projection", (projection) => projections.push(projection));
      client.connect();
      await vi.waitFor(() => expect(projections).toHaveLength(1));
      expect(ended).not.toHaveBeenCalled();
      expect(await sessions.resumeSession(host.sessionToken)).toMatchObject({
        playerId: host.player.playerId,
      });
    },
  );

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

    const guestReset = new Promise<string>((resolve) => {
      guestClient.client.once("session:ended", () => resolve("ended"));
      guestClient.client.once("session:projection", () => resolve("projection"));
    });
    const resetProjection = new Promise<SessionProjection>((resolve) => {
      hostClient.client.once("session:projection", resolve);
    });
    expect((await control("new-game")).status).toBe(200);
    await expect(resetProjection).resolves.toMatchObject({
      room: { code: host.room.code, status: "lobby", gameId: null },
      game: null,
      messages: [],
    });
    await expect(guestReset).resolves.toBe("ended");
    expect((await resetProjection).room.members).toHaveLength(1);
    const staleSession = await fetch(`${baseUrl}/api/session`, {
      headers: { cookie: `__Host-fq-session=${guest.sessionToken}` },
    });
    expect(staleSession.status).toBe(401);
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
      onRoomChanged: (roomId) => runtime.broadcastRoom(roomId),
      onGameStarted: (gameId) => runtime.activateGame(gameId),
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
    const roomUpdate = new Promise<SessionProjection>((resolve) => {
      host.client.once("session:projection", resolve);
    });
    const response = await fetch(`${baseUrl}/api/rooms/${createBody.room.code}/ready`, {
      method: "POST",
      headers: { "content-type": "application/json", origin, cookie: `fq-session=${guestToken}` },
      body: JSON.stringify({ protocolVersion: 2, ready: true }),
    });
    expect(response.status).toBe(200);
    const updatedRoom = await Promise.race([
      roomUpdate,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 300)),
    ]);
    expect(
      updatedRoom?.room.members.find((member) => member.playerId === guest.projection.playerId),
    ).toMatchObject({ ready: true });
    const hostAction = (action: string, extra = {}) =>
      fetch(`${baseUrl}/api/rooms/${createBody.room.code}/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin, cookie: `fq-session=${hostToken}` },
        body: JSON.stringify({ protocolVersion: 2, ...extra }),
      });
    expect((await hostAction("fill")).status).toBe(200);
    expect((await hostAction("ready", { ready: true })).status).toBe(200);
    const startedSession = new Promise<SessionProjection | null>((resolve) => {
      guest.client.on("session:projection", (session) => {
        if (session.room.status === "active") resolve(session);
      });
      setTimeout(() => resolve(null), 500);
    });
    expect((await hostAction("start")).status).toBe(200);
    await expect(startedSession).resolves.toMatchObject({
      room: { status: "active" },
      game: { controlStatus: "running" },
    });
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
