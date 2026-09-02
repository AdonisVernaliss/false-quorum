import { describe, expect, test, vi } from "vitest";

const acceptedAck = {
  accepted: true as const,
  commandId: "018f6f4e-7b1b-7a6d-8f9e-44e55f20c260",
  revision: 8,
};

const fakeSocket = vi.hoisted(() => ({
  connected: false,
  on() {
    return this;
  },
  emitWithAck() {
    return Promise.resolve(acceptedAck);
  },
  timeout() {
    return {
      emitWithAck() {
        return Promise.reject(new Error("acknowledgement timed out"));
      },
    };
  },
  disconnect() {},
}));

vi.mock("socket.io-client", () => ({ io: () => fakeSocket }));

import { connectGameSocket } from "./socket.js";

const handlers = {
  onConnected() {},
  onProjection() {},
  onSession() {},
  onReplaced() {},
  onSessionEnded() {},
  onChat() {},
  onConnectionError() {},
};

describe("GameConnection", () => {
  test("rejects a command instead of buffering it while disconnected", async () => {
    fakeSocket.connected = false;
    const connection = connectGameSocket(handlers);

    await expect(
      connection.sendCommand("018f6f4e-7b1b-7a6d-8f9e-44e55f20c250", 7, {
        type: "CAST_VOTE",
        targetId: "018f6f4e-7b1b-7a6d-8f9e-44e55f20c252",
      }),
    ).rejects.toThrow("SOCKET_DISCONNECTED");
  });

  test("bounds the wait for a command acknowledgement", async () => {
    fakeSocket.connected = true;
    const connection = connectGameSocket(handlers);

    await expect(
      connection.sendCommand("018f6f4e-7b1b-7a6d-8f9e-44e55f20c250", 7, {
        type: "CAST_VOTE",
        targetId: "018f6f4e-7b1b-7a6d-8f9e-44e55f20c252",
      }),
    ).rejects.toThrow("acknowledgement timed out");
  });
});
