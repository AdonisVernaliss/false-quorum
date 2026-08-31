import { createEngine, type ActorContext } from "@false-quorum/engine";
import { describe, expect, test } from "vitest";

import { createClassicMafiaGame } from "./create-game.js";
import { classicMafiaV1 } from "./ruleset.js";
import type { MafiaAbilityId, MafiaRoleId } from "./constants.js";
import type { MafiaGameState } from "./types.js";

const playerIds = ["p1", "p2", "p3", "p4", "p5", "p6"] as const;
const engine = createEngine(classicMafiaV1);

function createState(): MafiaGameState {
  return createClassicMafiaGame({ gameId: "game-1", playerIds, seed: "night-17" });
}

function playerActor(playerId: string): ActorContext {
  return { kind: "player", playerId };
}

function enterNight(): MafiaGameState {
  const result = engine.applyCommand(createState(), { kind: "system" }, { type: "EXPIRE_PHASE" });
  if (!result.accepted) throw new Error("Expected role reveal to expire");
  return result.state;
}

function playerWithRole(state: MafiaGameState, roleId: MafiaRoleId): string {
  const player = state.players.find((candidate) => candidate.roleId === roleId);
  if (player === undefined) throw new Error(`Missing ${roleId}`);
  return player.playerId;
}

function useAbility(
  state: MafiaGameState,
  actorId: string,
  abilityId: MafiaAbilityId,
  targetId: string,
): MafiaGameState {
  const result = engine.applyCommand(state, playerActor(actorId), {
    type: "USE_ABILITY",
    abilityId,
    targetId,
  });
  if (!result.accepted) throw new Error(`Expected ${abilityId} to be accepted: ${result.code}`);
  return result.state;
}

describe("role reveal", () => {
  test("only the assigned player can acknowledge their role", () => {
    const state = createState();
    const accepted = engine.applyCommand(state, playerActor("p1"), {
      type: "ACKNOWLEDGE_ROLE",
    });
    if (!accepted.accepted) throw new Error("Expected acknowledgement to be accepted");

    expect(
      accepted.state.players.find((player) => player.playerId === "p1")?.roleAcknowledged,
    ).toBe(true);

    const duplicate = engine.applyCommand(accepted.state, playerActor("p1"), {
      type: "ACKNOWLEDGE_ROLE",
    });
    const systemAttempt = engine.applyCommand(
      state,
      { kind: "system" },
      {
        type: "ACKNOWLEDGE_ROLE",
      },
    );

    expect(duplicate).toMatchObject({ accepted: false, code: "ROLE_ALREADY_ACKNOWLEDGED" });
    expect(duplicate.state).toBe(accepted.state);
    expect(systemAttempt).toMatchObject({ accepted: false, code: "PLAYER_REQUIRED" });
    expect(systemAttempt.state).toBe(state);
  });

  test("enters night after every player acknowledges", () => {
    let state = createState();

    for (const playerId of playerIds) {
      const result = engine.applyCommand(state, playerActor(playerId), {
        type: "ACKNOWLEDGE_ROLE",
      });
      if (!result.accepted) throw new Error(`Expected ${playerId} acknowledgement to be accepted`);
      state = result.state;
    }

    expect(state.players.every((player) => player.roleAcknowledged)).toBe(true);
    expect(state.phase).toBe("night");
    expect(state.revision).toBe(7);
  });

  test("only the system can expire role reveal and acknowledge remaining players", () => {
    const state = createState();
    const playerAttempt = engine.applyCommand(state, playerActor("p1"), {
      type: "EXPIRE_PHASE",
    });

    expect(playerAttempt).toMatchObject({ accepted: false, code: "SYSTEM_REQUIRED" });
    expect(playerAttempt.state).toBe(state);

    const expired = engine.applyCommand(state, { kind: "system" }, { type: "EXPIRE_PHASE" });
    if (!expired.accepted) throw new Error("Expected system expiry to be accepted");

    expect(expired.state.players.every((player) => player.roleAcknowledged)).toBe(true);
    expect(expired.state.phase).toBe("night");
    expect(expired.events).toHaveLength(7);
  });
});

describe("night actions", () => {
  test("enforces actor, ability, target, life, and duplicate restrictions without changing state", () => {
    const state = enterNight();
    const mafiaId = playerWithRole(state, "mafia");
    const civilianId = playerWithRole(state, "civilian");

    const selfTarget = engine.applyCommand(state, playerActor(mafiaId), {
      type: "USE_ABILITY",
      abilityId: "kill",
      targetId: mafiaId,
    });
    const wrongAbility = engine.applyCommand(state, playerActor(civilianId), {
      type: "USE_ABILITY",
      abilityId: "kill",
      targetId: mafiaId,
    });
    const deadState: MafiaGameState = {
      ...state,
      players: state.players.map((player) =>
        player.playerId === mafiaId ? { ...player, alive: false } : player,
      ),
    };
    const deadActor = engine.applyCommand(deadState, playerActor(mafiaId), {
      type: "USE_ABILITY",
      abilityId: "kill",
      targetId: civilianId,
    });

    expect(selfTarget).toMatchObject({ accepted: false, code: "TARGET_NOT_ALLOWED" });
    expect(wrongAbility).toMatchObject({ accepted: false, code: "ABILITY_NOT_OWNED" });
    expect(deadActor).toMatchObject({ accepted: false, code: "PLAYER_DEAD" });
    expect(selfTarget.state).toBe(state);
    expect(wrongAbility.state).toBe(state);
    expect(deadActor.state).toBe(deadState);

    const submitted = useAbility(state, mafiaId, "kill", civilianId);
    const duplicate = engine.applyCommand(submitted, playerActor(mafiaId), {
      type: "USE_ABILITY",
      abilityId: "kill",
      targetId: civilianId,
    });
    expect(duplicate).toMatchObject({ accepted: false, code: "ACTION_ALREADY_SUBMITTED" });
    expect(duplicate.state).toBe(submitted);
  });

  test("prevents the Doctor from protecting the same target on consecutive nights", () => {
    const initial = enterNight();
    const doctorId = playerWithRole(initial, "doctor");
    const protectedId = playerWithRole(initial, "civilian");
    const state: MafiaGameState = {
      ...initial,
      round: 2,
      players: initial.players.map((player) =>
        player.playerId === doctorId
          ? { ...player, lastTargets: { ...player.lastTargets, protect: protectedId } }
          : player,
      ),
    };

    const result = engine.applyCommand(state, playerActor(doctorId), {
      type: "USE_ABILITY",
      abilityId: "protect",
      targetId: protectedId,
    });

    expect(result).toMatchObject({ accepted: false, code: "CONSECUTIVE_PROTECTION" });
    expect(result.state).toBe(state);
  });

  test("resolves protection before the kill and keeps the Commissioner result private", () => {
    let state = enterNight();
    const mafiaId = playerWithRole(state, "mafia");
    const doctorId = playerWithRole(state, "doctor");
    const commissionerId = playerWithRole(state, "commissioner");
    const targetId = playerWithRole(state, "civilian");

    state = useAbility(state, mafiaId, "kill", targetId);
    state = useAbility(state, doctorId, "protect", targetId);
    state = useAbility(state, commissionerId, "investigate", mafiaId);

    expect(state.phase).toBe("discussion");
    expect(state.players.find((player) => player.playerId === targetId)?.alive).toBe(true);
    expect(state.privateResults[commissionerId]).toEqual([
      { round: 1, abilityId: "investigate", targetId: mafiaId, result: "THREAT" },
    ]);
    expect(engine.projectForPlayer(state, commissionerId).privateResults).toEqual([
      { round: 1, abilityId: "investigate", targetId: mafiaId, result: "THREAT" },
    ]);
    expect(engine.projectForPlayer(state, targetId).privateResults).toEqual([]);
  });

  test("resolves a submitted investigation even when that actor dies in the same night", () => {
    let state = enterNight();
    const mafiaId = playerWithRole(state, "mafia");
    const doctorId = playerWithRole(state, "doctor");
    const commissionerId = playerWithRole(state, "commissioner");
    const doctorTarget = playerWithRole(state, "civilian");

    state = useAbility(state, mafiaId, "kill", commissionerId);
    state = useAbility(state, doctorId, "protect", doctorTarget);
    state = useAbility(state, commissionerId, "investigate", mafiaId);

    expect(state.players.find((player) => player.playerId === commissionerId)?.alive).toBe(false);
    expect(state.privateResults[commissionerId]).toEqual([
      { round: 1, abilityId: "investigate", targetId: mafiaId, result: "THREAT" },
    ]);
    expect(engine.projectForPlayer(state, commissionerId).privateResults).toEqual([]);
  });

  test("lets only the system expire night and records skips before resolution", () => {
    const state = enterNight();
    const mafiaId = playerWithRole(state, "mafia");
    const targetId = playerWithRole(state, "civilian");
    const submitted = useAbility(state, mafiaId, "kill", targetId);

    const playerAttempt = engine.applyCommand(submitted, playerActor(mafiaId), {
      type: "EXPIRE_PHASE",
    });
    expect(playerAttempt).toMatchObject({ accepted: false, code: "SYSTEM_REQUIRED" });
    expect(playerAttempt.state).toBe(submitted);

    const expired = engine.applyCommand(submitted, { kind: "system" }, { type: "EXPIRE_PHASE" });
    if (!expired.accepted) throw new Error("Expected night to expire");

    expect(expired.events.filter((event) => event.type === "NightActionSkipped")).toHaveLength(2);
    expect(expired.state.players.find((player) => player.playerId === targetId)?.alive).toBe(false);
    expect(expired.state.phase).toBe("discussion");
  });
});
