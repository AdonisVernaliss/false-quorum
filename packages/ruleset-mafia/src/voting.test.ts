import { createEngine, type ActorContext } from "@false-quorum/engine";
import { describe, expect, test } from "vitest";

import type { MafiaRoleId } from "./constants.js";
import { createClassicMafiaGame } from "./create-game.js";
import { classicMafiaV1 } from "./ruleset.js";
import type { MafiaGameState } from "./types.js";

const playerIds = ["p1", "p2", "p3", "p4", "p5", "p6"] as const;
const engine = createEngine(classicMafiaV1);

function playerActor(playerId: string): ActorContext {
  return { kind: "player", playerId };
}

function createVotingState(): MafiaGameState {
  let state = createClassicMafiaGame({ gameId: "game-1", playerIds, seed: "voting-17" });
  for (let step = 0; step < 3; step += 1) {
    const result = engine.applyCommand(state, { kind: "system" }, { type: "EXPIRE_PHASE" });
    if (!result.accepted) throw new Error(`Expected phase ${state.phase} to expire`);
    state = result.state;
  }
  if (state.phase !== "voting") throw new Error("Expected voting phase");
  return state;
}

function playerWithRole(state: MafiaGameState, roleId: MafiaRoleId): string {
  const player = state.players.find((candidate) => candidate.roleId === roleId);
  if (player === undefined) throw new Error(`Missing ${roleId}`);
  return player.playerId;
}

function castVote(state: MafiaGameState, voterId: string, targetId: string): MafiaGameState {
  const result = engine.applyCommand(state, playerActor(voterId), {
    type: "CAST_VOTE",
    targetId,
  });
  if (!result.accepted) throw new Error(`Expected vote to be accepted: ${result.code}`);
  return result.state;
}

describe("discussion and voting", () => {
  test("only the system closes discussion", () => {
    const voting = createVotingState();
    const discussion: MafiaGameState = { ...voting, phase: "discussion" };

    const playerAttempt = engine.applyCommand(discussion, playerActor("p1"), {
      type: "EXPIRE_PHASE",
    });
    expect(playerAttempt).toMatchObject({ accepted: false, code: "SYSTEM_REQUIRED" });
    expect(playerAttempt.state).toBe(discussion);

    const expired = engine.applyCommand(
      discussion,
      { kind: "system" },
      {
        type: "EXPIRE_PHASE",
      },
    );
    expect(expired).toMatchObject({ accepted: true, state: { phase: "voting" } });
  });

  test("stores one replaceable vote per living player", () => {
    const initial = createVotingState();
    const firstTarget = "p2";
    const secondTarget = "p3";

    const first = castVote(initial, "p1", firstTarget);
    const replaced = castVote(first, "p1", secondTarget);

    expect(first.votes).toEqual({ p1: firstTarget });
    expect(replaced.votes).toEqual({ p1: secondTarget });
    expect(replaced.revision).toBe(first.revision + 1);
  });

  test("rejects dead voters, dead targets, non-players, and wrong-phase votes unchanged", () => {
    const initial = createVotingState();
    const deadState: MafiaGameState = {
      ...initial,
      players: initial.players.map((player) =>
        player.playerId === "p1" ? { ...player, alive: false } : player,
      ),
    };

    const deadVoter = engine.applyCommand(deadState, playerActor("p1"), {
      type: "CAST_VOTE",
      targetId: "p2",
    });
    const deadTarget = engine.applyCommand(deadState, playerActor("p2"), {
      type: "CAST_VOTE",
      targetId: "p1",
    });
    const systemVote = engine.applyCommand(
      initial,
      { kind: "system" },
      {
        type: "CAST_VOTE",
        targetId: "p1",
      },
    );
    const wrongPhase = engine.applyCommand({ ...initial, phase: "discussion" }, playerActor("p1"), {
      type: "CAST_VOTE",
      targetId: "p2",
    });

    expect(deadVoter).toMatchObject({ accepted: false, code: "PLAYER_DEAD" });
    expect(deadTarget).toMatchObject({ accepted: false, code: "TARGET_NOT_ALLOWED" });
    expect(systemVote).toMatchObject({ accepted: false, code: "PLAYER_REQUIRED" });
    expect(wrongPhase).toMatchObject({ accepted: false, code: "COMMAND_NOT_AVAILABLE" });
    expect(deadVoter.state).toBe(deadState);
    expect(deadTarget.state).toBe(deadState);
    expect(systemVote.state).toBe(initial);
  });

  test("closes early after every living player votes and Town wins by eliminating Mafia", () => {
    let state = createVotingState();
    const mafiaId = playerWithRole(state, "mafia");

    for (const voter of state.players.filter((player) => player.alive)) {
      state = castVote(state, voter.playerId, mafiaId);
    }

    expect(state.status).toBe("ended");
    expect(state.phase).toBe("ended");
    expect(state.winner).toBe("town");
    expect(state.players.find((player) => player.playerId === mafiaId)?.alive).toBe(false);
  });

  test("system timeout eliminates a unique plurality and starts the next night", () => {
    let state = createVotingState();
    const targetId = playerWithRole(state, "civilian");
    const voters = state.players.filter((player) => player.playerId !== targetId).slice(0, 3);
    state = castVote(state, voters[0]?.playerId ?? "", targetId);
    state = castVote(state, voters[1]?.playerId ?? "", targetId);
    state = castVote(state, voters[2]?.playerId ?? "", voters[0]?.playerId ?? "");

    const result = engine.applyCommand(state, { kind: "system" }, { type: "EXPIRE_PHASE" });
    if (!result.accepted) throw new Error("Expected voting timeout");

    expect(result.state.players.find((player) => player.playerId === targetId)?.alive).toBe(false);
    expect(result.state.phase).toBe("night");
    expect(result.state.round).toBe(2);
    const completedBallot = {
      [voters[0]?.playerId ?? ""]: targetId,
      [voters[1]?.playerId ?? ""]: targetId,
      [voters[2]?.playerId ?? ""]: voters[0]?.playerId,
    };
    expect(result.state.votes).toEqual(completedBallot);
    expect(engine.projectForPlayer(result.state, voters[0]?.playerId ?? "").votes).toEqual(
      completedBallot,
    );

    const discussion = engine.applyCommand(
      result.state,
      { kind: "system" },
      { type: "EXPIRE_PHASE" },
    );
    if (!discussion.accepted) throw new Error("Expected night timeout");
    const nextVote = engine.applyCommand(
      discussion.state,
      { kind: "system" },
      { type: "EXPIRE_PHASE" },
    );
    if (!nextVote.accepted) throw new Error("Expected discussion timeout");
    expect(nextVote.state).toMatchObject({ phase: "voting", votes: {} });
  });

  test("a tied timeout eliminates nobody and starts the next night", () => {
    let state = createVotingState();
    state = castVote(state, "p1", "p3");
    state = castVote(state, "p2", "p4");

    const before = state.players;
    const result = engine.applyCommand(state, { kind: "system" }, { type: "EXPIRE_PHASE" });
    if (!result.accepted) throw new Error("Expected voting timeout");

    expect(result.state.players).toEqual(before);
    expect(result.events.some((event) => event.type === "PlayerDied")).toBe(false);
    expect(result.state).toMatchObject({ phase: "night", round: 2, winner: null });
  });
});
