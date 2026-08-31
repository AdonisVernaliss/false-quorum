import { describe, expect, test } from "vitest";

import { createClassicMafiaGame } from "./create-game.js";
import { determineWinner } from "./win-conditions.js";

const playerIds = ["p1", "p2", "p3", "p4", "p5", "p6"] as const;

describe("determineWinner", () => {
  test("Town wins when no living Mafia remain", () => {
    const state = createClassicMafiaGame({ gameId: "game-1", playerIds, seed: "winner-17" });
    const players = state.players.map((player) =>
      player.factionId === "mafia" ? { ...player, alive: false } : player,
    );

    expect(determineWinner(players)).toBe("town");
  });

  test("Mafia wins at parity with all other living players", () => {
    const state = createClassicMafiaGame({ gameId: "game-1", playerIds, seed: "winner-17" });
    let townKept = false;
    const players = state.players.map((player) => {
      if (player.factionId === "mafia") return player;
      if (!townKept) {
        townKept = true;
        return player;
      }
      return { ...player, alive: false };
    });

    expect(determineWinner(players)).toBe("mafia");
  });

  test("returns no winner while Town still outnumbers Mafia", () => {
    const state = createClassicMafiaGame({ gameId: "game-1", playerIds, seed: "winner-17" });
    expect(determineWinner(state.players)).toBeNull();
  });

  test("keeps the match active while the Maniac contests either faction", () => {
    const state = createClassicMafiaGame({ gameId: "game-1", playerIds, seed: "winner-17" });
    const players = state.players.map((player, index) =>
      index === 0 ? { ...player, roleId: "maniac" as const, factionId: "maniac" as const } : player,
    );
    expect(determineWinner(players)).toBeNull();
    expect(
      determineWinner(
        players.map((player) =>
          player.factionId === "maniac" ? player : { ...player, alive: false },
        ),
      ),
    ).toBe("maniac");
  });

  test("declares a draw if simultaneous attacks leave nobody alive", () => {
    const state = createClassicMafiaGame({ gameId: "game-1", playerIds, seed: "winner-17" });
    expect(
      determineWinner(
        state.players,
        state.players.map((player) => player.playerId),
      ),
    ).toBe("draw");
  });
});
