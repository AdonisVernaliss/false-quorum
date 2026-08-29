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

async function connectClient(baseUrl: string, token: string) {
  const client = createClient(baseUrl, {
    autoConnect: false,
    forceNew: true,
    transports: ["websocket"],
    extraHeaders: {
      Cookie: `__Host-fq-session=${token}`,
      Origin: "https://game.example",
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
      body: JSON.stringify({ protocolVersion: 1, displayName: "Mara" }),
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
        protocolVersion: z.literal(1),
        room: z.object({ code: z.string(), status: z.literal("lobby") }),
      })
      .parse(await response.json());
    expect(responseBody.room.code).toMatch(/^[A-Z2-9]{6}$/);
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
      body: JSON.stringify({ protocolVersion: 1, displayName: "Mara" }),
    });
    const oversized = await fetch(`${baseUrl}/api/rooms`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://game.example" },
      body: JSON.stringify({ protocolVersion: 1, displayName: "x".repeat(20_000) }),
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
});

describe("authenticated Socket.IO", () => {
  test("replaces an old controller, reconnects the same seat, and deduplicates commands", async () => {
    const store = createMemoryStore();
    const sessions = new SessionService(store);
    const rooms = new RoomService(store, sessions);
    const commands = new GameCommandService(store, new GameQueue());
    const host = await rooms.createRoom({ displayName: "Host" });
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
      protocolVersion: 1 as const,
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
      protocolVersion: 1,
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
  });
});
