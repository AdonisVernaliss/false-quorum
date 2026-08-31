import type { ActorContext, Decision } from "@false-quorum/engine";

import { determineWinner } from "./win-conditions.js";
import type { MafiaCommand, MafiaEvent, MafiaGameState } from "./types.js";

function reject(code: string): Decision<MafiaEvent> {
  return { accepted: false, code };
}

export function decideDiscussionCommand(
  _state: MafiaGameState,
  actor: ActorContext,
  command: MafiaCommand,
): Decision<MafiaEvent> {
  if (command.type !== "EXPIRE_PHASE") return reject("COMMAND_NOT_AVAILABLE");
  if (actor.kind !== "system") return reject("SYSTEM_REQUIRED");
  return {
    accepted: true,
    events: [{ type: "PhaseChanged", phase: "voting", round: _state.round }],
  };
}

function mergedVotes(
  state: MafiaGameState,
  pendingVote: Extract<MafiaEvent, { type: "VoteCast" }> | null,
): Readonly<Record<string, string>> {
  return pendingVote === null
    ? state.votes
    : { ...state.votes, [pendingVote.voterId]: pendingVote.targetId };
}

function pluralityTarget(
  state: MafiaGameState,
  votes: Readonly<Record<string, string>>,
): string | null {
  const livingIds = new Set(
    state.players.filter((player) => player.alive).map((player) => player.playerId),
  );
  const totals = new Map<string, number>();
  for (const [voterId, targetId] of Object.entries(votes)) {
    if (livingIds.has(voterId) && livingIds.has(targetId)) {
      totals.set(targetId, (totals.get(targetId) ?? 0) + 1);
    }
  }
  const highest = Math.max(0, ...totals.values());
  const leaders = [...totals.entries()].filter(([, total]) => total === highest);
  return highest > 0 && leaders.length === 1 ? (leaders[0]?.[0] ?? null) : null;
}

function resolutionEvents(
  state: MafiaGameState,
  pendingVote: Extract<MafiaEvent, { type: "VoteCast" }> | null,
): MafiaEvent[] {
  const votes = mergedVotes(state, pendingVote);
  const targetId = pluralityTarget(state, votes);
  const events: MafiaEvent[] = [];
  let eliminatedId: string | null = null;

  if (targetId !== null && state.lawyerShields.includes(targetId)) {
    events.push(
      { type: "LawyerShieldConsumed", targetId },
      { type: "VoteResolved", round: state.round, outcome: "protected", targetId },
    );
  } else if (targetId !== null) {
    eliminatedId = targetId;
    events.push(
      { type: "PlayerDied", playerId: targetId, cause: "vote" },
      { type: "VoteResolved", round: state.round, outcome: "eliminated", targetId },
    );
  } else {
    events.push({
      type: "VoteResolved",
      round: state.round,
      outcome: Object.keys(votes).length === 0 ? "no-votes" : "tie",
    });
  }

  const winner = determineWinner(state.players, eliminatedId);
  events.push(
    winner === null
      ? { type: "PhaseChanged", phase: "night", round: state.round + 1 }
      : { type: "GameEnded", winner },
  );
  return events;
}

function decideVote(
  state: MafiaGameState,
  actor: ActorContext,
  command: Extract<MafiaCommand, { type: "CAST_VOTE" }>,
): Decision<MafiaEvent> {
  if (actor.kind !== "player") return reject("PLAYER_REQUIRED");
  const voter = state.players.find((player) => player.playerId === actor.playerId);
  if (voter === undefined) return reject("PLAYER_NOT_FOUND");
  if (!voter.alive) return reject("PLAYER_DEAD");

  const target = state.players.find((player) => player.playerId === command.targetId);
  if (target === undefined || !target.alive) return reject("TARGET_NOT_ALLOWED");

  const vote: Extract<MafiaEvent, { type: "VoteCast" }> = {
    type: "VoteCast",
    voterId: voter.playerId,
    targetId: target.playerId,
  };
  const votes = mergedVotes(state, vote);
  const everyLivingPlayerVoted = state.players
    .filter((player) => player.alive)
    .every((player) => votes[player.playerId] !== undefined);

  return {
    accepted: true,
    events: everyLivingPlayerVoted ? [vote, ...resolutionEvents(state, vote)] : [vote],
  };
}

export function decideVotingCommand(
  state: MafiaGameState,
  actor: ActorContext,
  command: MafiaCommand,
): Decision<MafiaEvent> {
  if (command.type === "CAST_VOTE") return decideVote(state, actor, command);
  if (command.type === "EXPIRE_PHASE") {
    if (actor.kind !== "system") return reject("SYSTEM_REQUIRED");
    return { accepted: true, events: resolutionEvents(state, null) };
  }
  return reject("COMMAND_NOT_AVAILABLE");
}
