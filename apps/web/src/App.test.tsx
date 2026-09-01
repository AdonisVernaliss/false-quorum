// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import type { PlayerProjectionDto, RoomDto } from "@false-quorum/protocol";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  mode: "classic",
  seatCount: 6,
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

type LifecycleProjection = PlayerProjectionDto & {
  readonly controlStatus: "running" | "paused" | "completed" | "aborted";
};

function projection(overrides: Partial<LifecycleProjection> = {}): LifecycleProjection {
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
  const value: LifecycleProjection = {
    protocolVersion: 2,
    gameId,
    controlStatus: "running",
    revision: 7,
    mode: "classic",
    status: "active",
    phase: "role-reveal",
    round: 1,
    phaseEndsAt: null,
    phaseDurationSeconds: null,
    self,
    players,
    privateRole: { roleId: "doctor", factionId: "town", abilityIds: ["protect"], allyIds: [] },
    privateResults: [],
    nightActionStatus: null,
    votes: {},
    publicEvents: [{ revision: 0, round: 1, kind: "phase-start", phase: "role-reveal" }],
    allowedCommands: [{ type: "ACKNOWLEDGE_ROLE" }],
    result: null,
    ...overrides,
  };
  return value;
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
    expect(screen.getByRole("button", { name: "Pause game" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Reveal role" }));
    expect(screen.getByText("Doctor")).toBeVisible();
    expect(screen.getByRole("button", { name: "Confirm role" })).toBeVisible();
  });

  test("renders phase, server timer state, table, and only allowed actions", () => {
    const voting = projection({
      phase: "voting",
      privateRole: { roleId: "civilian", factionId: "town", abilityIds: [], allyIds: [] },
      allowedCommands: [{ type: "CAST_VOTE", targetId: ids[1] }],
    });
    render(<App initialRoom={room} initialProjection={voting} />);

    expect(screen.getByRole("heading", { name: "Voting", level: 1 })).toBeVisible();
    expect(screen.getByText("Waiting for server deadline")).toBeVisible();
    expect(screen.getAllByText("Player 2").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Vote" })).toBeVisible();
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
    expect(screen.getByText("Reconnecting")).toBeVisible();
  });

  test("gives the host clear pause and early-finish controls", () => {
    render(<App initialRoom={room} initialProjection={projection({ phase: "discussion" })} />);

    expect(screen.getByRole("button", { name: "Pause game" })).toBeVisible();
    expect(screen.getByRole("button", { name: "End game" })).toBeVisible();
  });

  test("turns a paused game into a non-interactive table with a resume action", () => {
    render(
      <App
        initialRoom={room}
        initialProjection={projection({
          controlStatus: "paused",
          phase: "role-reveal",
          allowedCommands: [{ type: "ACKNOWLEDGE_ROLE" }],
        })}
      />,
    );

    expect(screen.getByRole("heading", { name: "Game paused" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Resume game" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Confirm role" })).not.toBeInTheDocument();
  });

  test("offers a new game after an early finish without revealing hidden roles", () => {
    render(
      <App
        initialRoom={room}
        initialProjection={projection({
          controlStatus: "aborted",
          phase: "night",
          allowedCommands: [],
          result: null,
        })}
      />,
    );

    expect(screen.getByRole("heading", { name: "Game ended early" })).toBeVisible();
    expect(screen.getByRole("button", { name: "New game" })).toBeVisible();
    expect(screen.queryByText("Mafia — Player 2")).not.toBeInTheDocument();
  });

  test("shows only the final verdict controls after a natural game ending", () => {
    render(
      <App
        initialRoom={room}
        initialProjection={projection({
          controlStatus: "completed",
          status: "ended",
          phase: "ended",
          allowedCommands: [],
          result: {
            winner: "town",
            roles: room.members.map((member, index) => ({
              playerId: member.playerId,
              roleId: index === 1 ? "mafia" : "civilian",
            })),
          },
        })}
      />,
    );

    expect(screen.getByText("Final verdict")).toBeVisible();
    expect(screen.getByRole("button", { name: "New game" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Pause game" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "End game" })).not.toBeInTheDocument();
  });

  test("shows an immediate, visible vote selection and the public tally", () => {
    const voting = projection({
      phase: "voting",
      privateRole: { roleId: "civilian", factionId: "town", abilityIds: [], allyIds: [] },
      allowedCommands: [{ type: "CAST_VOTE", targetId: ids[1] }],
      votes: { [ids[2]]: ids[1] },
      publicEvents: [
        { revision: 0, round: 1, kind: "phase-start", phase: "role-reveal" },
        { revision: 6, round: 1, kind: "phase-start", phase: "voting" },
      ],
    });
    render(<App initialRoom={room} initialProjection={voting} />);

    fireEvent.click(screen.getByRole("button", { name: "Vote" }));

    expect(screen.getByText("Your vote").parentElement).toHaveTextContent("Player 2");
    expect(screen.getByRole("button", { name: "Change vote" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const voteRecord = screen.getByText("Your vote").closest("section");
    if (voteRecord === null) throw new Error("Missing vote record");
    const playerThree = within(voteRecord).getByText("Player 3");
    expect(playerThree.closest("li")).toHaveTextContent("Player 2");
  });

  test("rolls back an optimistic vote when the server does not accept it", async () => {
    const voting = projection({
      phase: "voting",
      privateRole: { roleId: "civilian", factionId: "town", abilityIds: [], allyIds: [] },
      allowedCommands: [{ type: "CAST_VOTE", targetId: ids[1] }],
      votes: {},
      publicEvents: [
        { revision: 0, round: 1, kind: "phase-start", phase: "role-reveal" },
        { revision: 6, round: 1, kind: "phase-start", phase: "voting" },
      ],
    });
    render(<App initialRoom={room} initialProjection={voting} />);

    fireEvent.click(screen.getByRole("button", { name: "Vote" }));
    expect(screen.getByText("Your vote").parentElement).toHaveTextContent("Player 2");

    await waitFor(() => {
      expect(screen.getByText("Your vote").parentElement).toHaveTextContent("Not voted");
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Connection unavailable");
  });

  test("keeps the completed public ballot visible after voting closes", () => {
    const base = projection();
    const completed = projection({
      phase: "night",
      round: 2,
      players: base.players.map((player) =>
        player.playerId === ids[1] ? { ...player, alive: false } : player,
      ),
      privateRole: { roleId: "civilian", factionId: "town", abilityIds: [], allyIds: [] },
      allowedCommands: [],
      votes: { [ids[0]]: ids[1], [ids[1]]: ids[2], [ids[2]]: ids[1] },
      publicEvents: [
        { revision: 6, round: 1, kind: "phase-start", phase: "voting" },
        {
          revision: 10,
          round: 1,
          kind: "vote-result",
          outcome: "eliminated",
          playerIds: [ids[1]],
        },
        { revision: 11, round: 2, kind: "phase-start", phase: "night" },
      ],
    });
    render(<App initialRoom={room} initialProjection={completed} />);

    const voteRecord = screen.getByText("Your vote").closest("section");
    if (voteRecord === null) throw new Error("Missing completed vote record");
    expect(screen.getByText("Your vote").parentElement).toHaveTextContent("Player 2");
    const eliminatedVoter = within(voteRecord)
      .getAllByRole("listitem")
      .find((row) => row.firstElementChild?.textContent === "Player 2");
    expect(eliminatedVoter).toHaveTextContent("Player 3");
  });

  test("announces the new phase together with the previous global outcome", () => {
    render(
      <App
        initialRoom={room}
        initialProjection={projection({
          phase: "discussion",
          allowedCommands: [],
          publicEvents: [
            { revision: 0, round: 1, kind: "phase-start", phase: "role-reveal" },
            { revision: 6, round: 1, kind: "night-result", playerIds: [] },
            { revision: 7, round: 1, kind: "phase-start", phase: "discussion" },
          ],
        })}
      />,
    );

    expect(screen.getByRole("heading", { name: "Discussion", level: 2 })).toBeVisible();
    expect(screen.getAllByText("The night passed without a death.").length).toBeGreaterThan(0);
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
