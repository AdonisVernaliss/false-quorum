import { describe, expect, test } from "vitest";

import { createClassicMafiaGame, createMafiaGame } from "./create-game.js";
import { presetForMode } from "./preset.js";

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
    ).toThrow("6 to 12");

    expect(() =>
      createClassicMafiaGame({
        gameId: "game-1",
        playerIds: ["p1", "p1", "p3", "p4", "p5", "p6"],
        seed: "classic-six-17",
      }),
    ).toThrow("unique");
  });

  test("scales the Classic mode to eight players without adding special roles", () => {
    const state = createClassicMafiaGame({
      gameId: "game-8",
      playerIds: ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"],
      seed: "classic-eight-17",
    });

    const roles = state.players.map((player) => player.roleId);
    expect(roles.filter((role) => role === "mafia")).toHaveLength(2);
    expect(roles.filter((role) => role === "doctor")).toHaveLength(1);
    expect(roles.filter((role) => role === "commissioner")).toHaveLength(1);
    expect(roles.filter((role) => role === "civilian")).toHaveLength(4);
  });

  test.each([
    [8, { don: 1, mafia: 1, doctor: 1, commissioner: 1, escort: 1, civilian: 3 }],
    [9, { don: 1, mafia: 1, doctor: 1, commissioner: 1, escort: 1, maniac: 1, civilian: 3 }],
    [
      10,
      {
        don: 1,
        mafia: 1,
        doctor: 1,
        commissioner: 1,
        escort: 1,
        maniac: 1,
        bodyguard: 1,
        civilian: 3,
      },
    ],
    [
      11,
      {
        don: 1,
        mafia: 2,
        doctor: 1,
        commissioner: 1,
        escort: 1,
        maniac: 1,
        bodyguard: 1,
        civilian: 3,
      },
    ],
    [
      12,
      {
        don: 1,
        mafia: 1,
        lawyer: 1,
        doctor: 1,
        commissioner: 1,
        escort: 1,
        maniac: 1,
        bodyguard: 1,
        civilian: 4,
      },
    ],
  ] as const)("uses the balanced Extended distribution for %i players", (seatCount, expected) => {
    const preset = presetForMode("extended", seatCount);
    const counts = Object.fromEntries(
      [...new Set(preset.roles)].map((role) => [
        role,
        preset.roles.filter((candidate) => candidate === role).length,
      ]),
    );

    expect(counts).toEqual(expected);
    expect(preset.roles).toHaveLength(seatCount);
  });

  test("creates Extended games and rejects unsupported mode sizes", () => {
    const state = createMafiaGame({
      gameId: "extended-9",
      mode: "extended",
      playerIds: ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9"],
      seed: "extended-nine-17",
    });

    expect(state.mode).toBe("extended");
    expect(state.players.some((player) => player.roleId === "maniac")).toBe(true);
    expect(() => presetForMode("extended", 7)).toThrow("8 to 12");
  });
});
