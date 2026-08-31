import { describe, expect, test } from "vitest";

import { createClassicMafiaGame } from "./create-game.js";
import { projectClassicMafiaForPlayer } from "./project.js";
import type { MafiaGameState, PlayerProjection } from "./types.js";

const seed = "projection-secret-seed";
const playerIds = ["p1", "p2", "p3", "p4", "p5", "p6"] as const;

function createState(): MafiaGameState {
  return createClassicMafiaGame({ gameId: "game-1", playerIds, seed });
}

function playerWithRole(state: MafiaGameState, roleId: string): string {
  const player = state.players.find((candidate) => candidate.roleId === roleId);
  if (player === undefined) throw new Error(`Missing ${roleId}`);
  return player.playerId;
}

function projectedRoleIds(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(projectedRoleIds);
  if (value === null || typeof value !== "object") return [];

  return Object.entries(value).flatMap(([key, child]) =>
    key === "roleId" && typeof child === "string" ? [child] : projectedRoleIds(child),
  );
}

function expectNoInternalRandomness(projection: PlayerProjection): void {
  const serialized = JSON.stringify(projection);
  expect(serialized).not.toContain(seed);
  expect(serialized).not.toContain("randomState");
  expect(serialized).not.toContain("algorithm");
}

describe("projectClassicMafiaForPlayer", () => {
  test.each(["civilian", "mafia", "doctor", "commissioner"] as const)(
    "shows a living %s only their own role",
    (roleId) => {
      const state = createState();
      const playerId = playerWithRole(state, roleId);

      const projection = projectClassicMafiaForPlayer(state, playerId);

      expect(projection.privateRole).toMatchObject({ roleId });
      expect(projectedRoleIds(projection)).toEqual([roleId]);
      expect(projection.result).toBeNull();
      expectNoInternalRandomness(projection);
    },
  );

  test("shows the Commissioner only their own completed investigations", () => {
    const initial = createState();
    const commissionerId = playerWithRole(initial, "commissioner");
    const mafiaId = playerWithRole(initial, "mafia");
    const state: MafiaGameState = {
      ...initial,
      privateResults: {
        [commissionerId]: [
          { round: 1, abilityId: "investigate", targetId: mafiaId, result: "THREAT" },
        ],
      },
    };

    const commissioner = projectClassicMafiaForPlayer(state, commissionerId);
    const civilian = projectClassicMafiaForPlayer(initial, playerWithRole(initial, "civilian"));

    expect(commissioner.privateResults).toEqual([
      { round: 1, abilityId: "investigate", targetId: mafiaId, result: "THREAT" },
    ]);
    expect(civilian.privateResults).toEqual([]);
  });

  test("gives a dead player a public-only projection", () => {
    const initial = createState();
    const doctorId = playerWithRole(initial, "doctor");
    const state: MafiaGameState = {
      ...initial,
      players: initial.players.map((player) =>
        player.playerId === doctorId ? { ...player, alive: false } : player,
      ),
    };

    const projection = projectClassicMafiaForPlayer(state, doctorId);

    expect(projection.privateRole).toBeNull();
    expect(projection.privateResults).toEqual([]);
    expect(projectedRoleIds(projection)).toEqual([]);
  });

  test("reveals every role only after the game ends", () => {
    const initial = createState();
    const state: MafiaGameState = {
      ...initial,
      status: "ended",
      phase: "ended",
      winner: "town",
    };

    const projection = projectClassicMafiaForPlayer(state, "p1");

    expect(projection.result?.winner).toBe("town");
    expect(projection.result?.roles).toEqual(
      state.players.map(({ playerId, roleId }) => ({ playerId, roleId })),
    );
    expect(projectedRoleIds(projection).sort()).toEqual(
      [projection.privateRole?.roleId, ...state.players.map((player) => player.roleId)]
        .filter((roleId) => roleId !== undefined)
        .sort(),
    );
    expectNoInternalRandomness(projection);
  });

  test("projects live votes and public milestones without exposing night actors", () => {
    const initial = createState();
    const state: MafiaGameState = {
      ...initial,
      phase: "voting",
      votes: { p1: "p2" },
      publicEvents: [
        ...initial.publicEvents,
        { revision: 4, round: 1, kind: "night-result", playerIds: ["p4"] },
      ],
    };

    const projection = projectClassicMafiaForPlayer(state, "p3");
    expect(projection.votes).toEqual({ p1: "p2" });
    expect(projection.publicEvents.at(-1)).toEqual({
      revision: 4,
      round: 1,
      kind: "night-result",
      playerIds: ["p4"],
    });
    expect(JSON.stringify(projection)).not.toContain("actorId");
  });
});
