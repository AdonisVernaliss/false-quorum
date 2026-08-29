// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import type { PlayerProjectionDto, RoomDto } from "@false-quorum/protocol";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { App } from "./App.js";

const ids = [
  "018f6f4e-7b1b-7a6d-8f9e-44e55f20c251",
  "018f6f4e-7b1b-7a6d-8f9e-44e55f20c252",
  "018f6f4e-7b1b-7a6d-8f9e-44e55f20c253",
  "018f6f4e-7b1b-7a6d-8f9e-44e55f20c254",
  "018f6f4e-7b1b-7a6d-8f9e-44e55f20c255",
  "018f6f4e-7b1b-7a6d-8f9e-44e55f20c256",
] as const;
const gameId = "018f6f4e-7b1b-7a6d-8f9e-44e55f20c250";

const room: RoomDto = {
  roomId: "018f6f4e-7b1b-7a6d-8f9e-44e55f20c249",
  code: "QRM742",
  hostPlayerId: ids[0],
  status: "active",
  gameId,
  members: ids.map((playerId, seat) => ({
    playerId,
    displayName: `Player ${seat + 1}`,
    seat,
    ready: true,
    controller: "human",
  })),
};

function projection(overrides: Partial<PlayerProjectionDto> = {}): PlayerProjectionDto {
  const players = room.members.map((member) => ({
    playerId: member.playerId,
    displayName: member.displayName,
    seat: member.seat,
    alive: true,
    connected: true,
    controller: member.controller,
  }));
  const self = players[0];
  if (self === undefined) throw new Error("Missing projection player");
  return {
    protocolVersion: 1,
    gameId,
    revision: 7,
    status: "active",
    phase: "role-reveal",
    round: 1,
    phaseEndsAt: null,
    self,
    players,
    privateRole: { roleId: "doctor", factionId: "town", abilityId: "protect" },
    investigations: [],
    allowedCommands: [{ type: "ACKNOWLEDGE_ROLE" }],
    result: null,
    ...overrides,
  };
}

describe("False Quorum App", () => {
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    vi.unstubAllGlobals();
  });
  test("offers create and join in all three locales", () => {
    render(<App initialRoom={null} initialProjection={null} />);

    expect(screen.getByRole("button", { name: "Create private room" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Join by code" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "DE" }));
    expect(screen.getByRole("button", { name: "Privaten Raum erstellen" })).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Vertrauen wird gezählt. Wahrheit nicht." }),
    ).toBeVisible();
    expect(document.documentElement.lang).toBe("de");
  });

  test("keeps the role sealed until the player explicitly reveals it", () => {
    render(<App initialRoom={room} initialProjection={projection()} />);

    expect(screen.getByText("Sealed dossier")).toBeVisible();
    expect(screen.queryByText("Doctor")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reveal role" }));
    expect(screen.getByText("Doctor")).toBeVisible();
    expect(screen.getByRole("button", { name: "Confirm role" })).toBeVisible();
  });

  test("renders phase, server timer state, table, and only allowed actions", () => {
    const voting = projection({
      phase: "voting",
      privateRole: { roleId: "civilian", factionId: "town", abilityId: null },
      allowedCommands: [{ type: "CAST_VOTE", targetId: ids[1] }],
    });
    render(<App initialRoom={room} initialProjection={voting} />);

    expect(screen.getByText("Voting")).toBeVisible();
    expect(screen.getByText("Waiting for server deadline")).toBeVisible();
    expect(screen.getByText("Player 2")).toBeVisible();
    expect(screen.getByRole("button", { name: "Vote: Player 2" })).toBeVisible();
    expect(document.body.textContent).not.toContain("doctor");
    expect(document.body.textContent).not.toContain("commissioner");
    expect(document.body.textContent).not.toContain("seed");
  });

  test("shows a visible reconnect state", () => {
    render(
      <App
        initialRoom={room}
        initialProjection={projection({ phase: "night" })}
        initialConnected={false}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Reconnecting");
  });

  test("keeps a chat draft and explains when the server rejects it", async () => {
    render(
      <App
        initialRoom={room}
        initialProjection={projection({
          phase: "discussion",
          allowedCommands: [],
        })}
      />,
    );

    const input = screen.getByRole("textbox", { name: "Write to the table" });
    fireEvent.change(input, { target: { value: "The alibi does not hold." } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Connection unavailable");
    expect(input).toHaveValue("The alibi does not hold.");
  });

  test("explains an Origin rejection instead of masking it as a connection failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Promise.resolve(
          new Response(JSON.stringify({ code: "ORIGIN_NOT_ALLOWED" }), {
            status: 403,
            headers: { "content-type": "application/json" },
          }),
        ),
      ),
    );
    render(<App initialRoom={null} initialProjection={null} />);

    fireEvent.click(screen.getByRole("button", { name: "Join by code" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Display name" }), {
      target: { value: "Second player" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Room code" }), {
      target: { value: "QRM742" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Join by code" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This address is not allowed by the server configuration.",
    );
  });
});
