import { createEngine, type ActorContext } from "@false-quorum/engine";
import { describe, expect, test } from "vitest";

import type { MafiaAbilityId, MafiaRoleId } from "./constants.js";
import { createClassicMafiaGame, createMafiaGame } from "./create-game.js";
import { mafiaV2 } from "./ruleset.js";
import type { MafiaGameState } from "./types.js";

const engine = createEngine(mafiaV2);

function ids(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `p${index + 1}`);
}

function actor(playerId: string): ActorContext {
  return { kind: "player", playerId };
}

function role(state: MafiaGameState, roleId: MafiaRoleId): string {
  const player = state.players.find((candidate) => candidate.roleId === roleId);
  if (player === undefined) throw new Error(`Missing ${roleId}`);
  return player.playerId;
}

function enterNight(state: MafiaGameState): MafiaGameState {
  const result = engine.applyCommand(state, { kind: "system" }, { type: "EXPIRE_PHASE" });
  if (!result.accepted) throw new Error(`Could not expire ${state.phase}`);
  return result.state;
}

function use(
  state: MafiaGameState,
  playerId: string,
  abilityId: MafiaAbilityId,
  targetId: string,
): MafiaGameState {
  const result = engine.applyCommand(state, actor(playerId), {
    type: "USE_ABILITY",
    abilityId,
    targetId,
  });
  if (!result.accepted) throw new Error(`${abilityId} rejected: ${result.code}`);
  return result.state;
}

function expire(state: MafiaGameState): MafiaGameState {
  const result = engine.applyCommand(state, { kind: "system" }, { type: "EXPIRE_PHASE" });
  if (!result.accepted) throw new Error(`Could not expire ${state.phase}: ${result.code}`);
  return result.state;
}

function mafiaKiller(state: MafiaGameState): string {
  const killer = state.players.find((player) =>
    engine
      .getAllowedCommands(state, player.playerId)
      .some((command) => command.type === "USE_ABILITY" && command.abilityId === "kill"),
  );
  if (killer === undefined) throw new Error("Missing factional killer");
  return killer.playerId;
}

describe("balanced role abilities", () => {
  test("gives the Commissioner a choice between investigation and a single protected shot", () => {
    let state = enterNight(
      createClassicMafiaGame({
        gameId: "commissioner",
        playerIds: ids(6),
        seed: "commissioner-17",
      }),
    );
    const commissionerId = role(state, "commissioner");
    const doctorId = role(state, "doctor");
    const civilians = state.players.filter((player) => player.roleId === "civilian");
    const targetId = civilians[0]?.playerId;
    const mafiaTargetId = civilians[1]?.playerId;
    if (targetId === undefined || mafiaTargetId === undefined) throw new Error("Missing civilians");
    const abilities = engine
      .getAllowedCommands(state, commissionerId)
      .flatMap((command) => (command.type === "USE_ABILITY" ? [command.abilityId] : []));

    expect(new Set(abilities)).toEqual(new Set(["investigate", "commissioner-shot"]));
    state = use(state, mafiaKiller(state), "kill", mafiaTargetId);
    state = use(state, doctorId, "protect", targetId);
    state = use(state, commissionerId, "commissioner-shot", targetId);

    expect(state.phase).toBe("discussion");
    expect(state.players.find((player) => player.playerId === targetId)?.alive).toBe(true);
    state = expire(expire(state));
    expect(state.phase).toBe("night");

    const nextAbilities = engine
      .getAllowedCommands(state, commissionerId)
      .flatMap((command) => (command.type === "USE_ABILITY" ? [command.abilityId] : []));
    expect(new Set(nextAbilities)).toEqual(new Set(["investigate"]));
  });

  test("allows the Doctor to heal self or others but not repeat the same target", () => {
    let state = enterNight(
      createClassicMafiaGame({ gameId: "doctor", playerIds: ids(6), seed: "doctor-self-17" }),
    );
    const doctorId = role(state, "doctor");
    const killerId = mafiaKiller(state);
    expect(
      engine
        .getAllowedCommands(state, doctorId)
        .some(
          (command) =>
            command.type === "USE_ABILITY" &&
            command.abilityId === "protect" &&
            command.targetId === doctorId,
        ),
    ).toBe(true);

    state = use(state, killerId, "kill", doctorId);
    state = use(state, doctorId, "protect", doctorId);
    state = use(state, role(state, "commissioner"), "investigate", killerId);
    expect(state.players.find((player) => player.playerId === doctorId)?.alive).toBe(true);
    state = expire(expire(state));

    const repeated = engine.applyCommand(state, actor(doctorId), {
      type: "USE_ABILITY",
      abilityId: "protect",
      targetId: doctorId,
    });
    expect(repeated).toMatchObject({ accepted: false, code: "CONSECUTIVE_PROTECTION" });
  });

  test("resolves roleblock before the factional Mafia attack", () => {
    let state = enterNight(
      createMafiaGame({ gameId: "escort", mode: "extended", playerIds: ids(8), seed: "escort-17" }),
    );
    const killerId = mafiaKiller(state);
    const targetId = role(state, "civilian");
    state = use(state, killerId, "kill", targetId);
    state = use(state, role(state, "escort"), "roleblock", killerId);
    state = expire(state);

    expect(state.phase).toBe("discussion");
    expect(state.players.find((player) => player.playerId === targetId)?.alive).toBe(true);
    expect(state.publicEvents.at(-2)).toMatchObject({ kind: "night-result", playerIds: [] });
  });

  test("lets the Bodyguard intercept one attack and die in the target's place", () => {
    let state = enterNight(
      createMafiaGame({ gameId: "guard", mode: "extended", playerIds: ids(10), seed: "guard-17" }),
    );
    const bodyguardId = role(state, "bodyguard");
    const targetId = role(state, "civilian");
    state = use(state, mafiaKiller(state), "kill", targetId);
    state = use(state, bodyguardId, "guard", targetId);
    state = expire(state);

    expect(state.players.find((player) => player.playerId === targetId)?.alive).toBe(true);
    expect(state.players.find((player) => player.playerId === bodyguardId)?.alive).toBe(false);
  });

  test("applies one protection to one of simultaneous Mafia and Maniac attacks", () => {
    let state = enterNight(
      createMafiaGame({
        gameId: "attacks",
        mode: "extended",
        playerIds: ids(9),
        seed: "attacks-17",
      }),
    );
    const targetId = role(state, "civilian");
    state = use(state, mafiaKiller(state), "kill", targetId);
    state = use(state, role(state, "maniac"), "serial-kill", targetId);
    state = use(state, role(state, "doctor"), "protect", targetId);
    state = expire(state);

    expect(state.players.find((player) => player.playerId === targetId)?.alive).toBe(false);
  });

  test("keeps Don findings and Mafia allies private", () => {
    let state = enterNight(
      createMafiaGame({ gameId: "don", mode: "extended", playerIds: ids(8), seed: "don-17" }),
    );
    const donId = role(state, "don");
    const commissionerId = role(state, "commissioner");
    state = use(state, donId, "find-commissioner", commissionerId);
    state = expire(state);

    expect(engine.projectForPlayer(state, donId).privateResults).toContainEqual({
      round: 1,
      abilityId: "find-commissioner",
      targetId: commissionerId,
      result: "COMMISSIONER",
    });
    expect(engine.projectForPlayer(state, role(state, "civilian")).privateResults).toEqual([]);
    expect(engine.projectForPlayer(state, donId).privateRole?.allyIds).toContain(
      role(state, "mafia"),
    );
  });

  test("lets the Lawyer prevent the next day elimination once", () => {
    let state = enterNight(
      createMafiaGame({
        gameId: "lawyer",
        mode: "extended",
        playerIds: ids(12),
        seed: "lawyer-17",
      }),
    );
    const targetId = role(state, "civilian");
    state = use(state, role(state, "lawyer"), "defend", targetId);
    state = expire(state);
    state = expire(state);
    for (const voter of state.players.filter((player) => player.alive)) {
      const result = engine.applyCommand(state, actor(voter.playerId), {
        type: "CAST_VOTE",
        targetId,
      });
      if (!result.accepted) throw new Error(`Vote rejected: ${result.code}`);
      state = result.state;
    }

    expect(state.phase).toBe("night");
    expect(state.players.find((player) => player.playerId === targetId)?.alive).toBe(true);
    expect(
      state.publicEvents.some(
        (event) => event.kind === "vote-result" && event.outcome === "protected",
      ),
    ).toBe(true);
  });
});
