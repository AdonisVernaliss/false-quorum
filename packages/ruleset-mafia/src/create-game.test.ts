import { describe, expect, test } from "vitest";

import { createClassicMafiaGame } from "./create-game.js";

const playerIds = ["p1", "p2", "p3", "p4", "p5", "p6"] as const;

describe("createClassicMafiaGame", () => {
  test("creates the exact Classic Six distribution deterministically", () => {
    const state = createClassicMafiaGame({
      gameId: "game-1",
      playerIds,
      seed: "classic-six-17",
    });

    expect(state.players.map(({ playerId, roleId }) => [playerId, roleId])).toEqual([
      ["p1", "doctor"],
      ["p2", "mafia"],
      ["p3", "civilian"],
      ["p4", "civilian"],
      ["p5", "civilian"],
      ["p6", "commissioner"],
    ]);
    const roleIds = state.players.map((player) => player.roleId);
    expect(roleIds.filter((roleId) => roleId === "civilian")).toHaveLength(3);
    expect(roleIds.filter((roleId) => roleId === "commissioner")).toHaveLength(1);
    expect(roleIds.filter((roleId) => roleId === "doctor")).toHaveLength(1);
    expect(roleIds.filter((roleId) => roleId === "mafia")).toHaveLength(1);
    expect(createClassicMafiaGame({ gameId: "game-1", playerIds, seed: "classic-six-17" })).toEqual(
      state,
    );
  });

  test("rejects the wrong player count and duplicate player IDs", () => {
    expect(() =>
      createClassicMafiaGame({
        gameId: "game-1",
        playerIds: playerIds.slice(0, 5),
        seed: "classic-six-17",
      }),
    ).toThrow("exactly 6");

    expect(() =>
      createClassicMafiaGame({
        gameId: "game-1",
        playerIds: ["p1", "p1", "p3", "p4", "p5", "p6"],
        seed: "classic-six-17",
      }),
    ).toThrow("unique");
  });
});
