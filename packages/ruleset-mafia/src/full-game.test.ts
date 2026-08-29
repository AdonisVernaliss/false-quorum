import { createEngine, type ActorContext, type SequencedEvent } from "@false-quorum/engine";
import { describe, expect, test } from "vitest";

import type { MafiaRoleId } from "./constants.js";
import { createClassicMafiaGame } from "./create-game.js";
import { classicMafiaV1 } from "./ruleset.js";
import type { MafiaCommand, MafiaEvent, MafiaGameState } from "./types.js";

const playerIds = ["p1", "p2", "p3", "p4", "p5", "p6"] as const;
const engine = createEngine(classicMafiaV1);

function playerWithRole(state: MafiaGameState, roleId: MafiaRoleId): string {
  const player = state.players.find((candidate) => candidate.roleId === roleId);
  if (player === undefined) throw new Error(`Missing ${roleId}`);
  return player.playerId;
}

describe("Classic Mafia complete match", () => {
  test("reaches Town victory and replays to the identical final state", () => {
    const initial = createClassicMafiaGame({
      gameId: "game-1",
      playerIds,
      seed: "complete-match-17",
    });
    let state = initial;
    const events: SequencedEvent<MafiaEvent>[] = [];

    const apply = (actor: ActorContext, command: MafiaCommand): void => {
      const result = engine.applyCommand(state, actor, command);
      if (!result.accepted) throw new Error(`Command rejected: ${result.code}`);
      events.push(...result.events);
      state = result.state;
    };

    apply({ kind: "system" }, { type: "EXPIRE_PHASE" });
    const mafiaId = playerWithRole(state, "mafia");
    const doctorId = playerWithRole(state, "doctor");
    const commissionerId = playerWithRole(state, "commissioner");
    const civilians = state.players
      .filter((player) => player.roleId === "civilian")
      .map((player) => player.playerId);
    const nightTarget = civilians[0];
    const protectedTarget = civilians[1];
    if (nightTarget === undefined || protectedTarget === undefined) {
      throw new Error("Classic Six civilian invariant failed");
    }

    apply(
      { kind: "player", playerId: mafiaId },
      { type: "USE_ABILITY", abilityId: "kill", targetId: nightTarget },
    );
    apply(
      { kind: "player", playerId: doctorId },
      { type: "USE_ABILITY", abilityId: "protect", targetId: protectedTarget },
    );
    apply(
      { kind: "player", playerId: commissionerId },
      { type: "USE_ABILITY", abilityId: "investigate", targetId: mafiaId },
    );
    expect(state.phase).toBe("discussion");

    apply({ kind: "system" }, { type: "EXPIRE_PHASE" });
    for (const voter of state.players.filter((player) => player.alive)) {
      apply({ kind: "player", playerId: voter.playerId }, { type: "CAST_VOTE", targetId: mafiaId });
    }

    expect(state).toMatchObject({ status: "ended", phase: "ended", winner: "town" });
    expect(engine.getAllowedCommands(state, commissionerId)).toEqual([]);
    expect(engine.projectForPlayer(state, commissionerId).result?.roles).toHaveLength(6);
    expect(engine.replay(initial, events)).toEqual(state);
  });
});
