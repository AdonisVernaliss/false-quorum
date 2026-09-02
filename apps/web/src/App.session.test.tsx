// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { RoomDto } from "@false-quorum/protocol";
import type { SocketHandlers } from "./socket.js";

const transport = vi.hoisted(() => ({ handlers: null as SocketHandlers | null }));
vi.mock("./socket.js", () => ({
  connectGameSocket(handlers: SocketHandlers) {
    transport.handlers = handlers;
    return { disconnect() {} };
  },
}));

import { App } from "./App.js";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  transport.handlers = null;
});

test("returns a released guest to the entry screen without a stale roster", async () => {
  const playerId = "018f6f4e-7b1b-7a6d-8f9e-44e55f20c251";
  const hostId = "018f6f4e-7b1b-7a6d-8f9e-44e55f20c252";
  vi.stubGlobal("fetch", () =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          protocolVersion: 2,
          playerId,
          room: {
            roomId: "018f6f4e-7b1b-7a6d-8f9e-44e55f20c249",
            code: "QRM742",
            hostPlayerId: hostId,
            mode: "classic",
            seatCount: 6,
            status: "lobby",
            gameId: null,
            members: [
              {
                playerId,
                displayName: "Previous guest",
                seat: 1,
                ready: false,
                controller: "human",
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    ),
  );
  render(<App />);
  await screen.findByText("Previous guest");
  await waitFor(() => expect(transport.handlers).not.toBeNull());
  act(() => transport.handlers?.onSessionEnded());
  expect(screen.getByRole("button", { name: "Join by code" })).toBeVisible();
  expect(screen.queryByText("Previous guest")).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Your seat was released");
});

test("does not overwrite a newer room push with a delayed HTTP response", async () => {
  const playerId = "018f6f4e-7b1b-7a6d-8f9e-44e55f20c251";
  const room: RoomDto = {
    roomId: "018f6f4e-7b1b-7a6d-8f9e-44e55f20c249",
    code: "QRM742",
    hostPlayerId: playerId,
    mode: "classic",
    seatCount: 6,
    status: "lobby",
    gameId: null,
    members: [
      { playerId, displayName: "Host", seat: 0, ready: false, controller: "human" },
      {
        playerId: "018f6f4e-7b1b-7a6d-8f9e-44e55f20c252",
        displayName: "Previous guest",
        seat: 1,
        ready: false,
        controller: "human",
      },
    ],
  };
  let finishResponse: (response: Response) => void = () => {};
  const pendingResponse = new Promise<Response>((resolve) => {
    finishResponse = resolve;
  });
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  vi.stubGlobal("fetch", (url: string) =>
    url === "/api/session"
      ? Promise.resolve(json({ protocolVersion: 2, playerId, room }))
      : pendingResponse,
  );
  render(<App />);
  await screen.findByText("Previous guest");
  await waitFor(() => expect(transport.handlers).not.toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Fill empty seats" }));
  act(() =>
    transport.handlers?.onSession({
      playerId,
      roomCode: room.code,
      room: { ...room, members: room.members.slice(0, 1) },
      game: null,
      messages: [],
    }),
  );
  await act(async () => {
    finishResponse(json({ protocolVersion: 2, room }));
    await pendingResponse;
  });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Fill empty seats" })).toBeEnabled(),
  );
  expect(screen.queryByText("Previous guest")).not.toBeInTheDocument();
});
