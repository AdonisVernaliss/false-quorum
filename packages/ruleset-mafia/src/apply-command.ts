import type { ActorContext, Decision, SequencedEvent } from "@false-quorum/engine";

import { decideNightCommand } from "./night.js";
import type { MafiaCommand, MafiaEvent, MafiaGameState } from "./types.js";
import { decideDiscussionCommand, decideVotingCommand } from "./voting.js";

function reject(code: string): Decision<MafiaEvent> {
  return { accepted: false, code };
}

function decideRoleReveal(
  state: MafiaGameState,
  actor: ActorContext,
  command: MafiaCommand,
): Decision<MafiaEvent> {
  if (command.type === "ACKNOWLEDGE_ROLE") {
    if (actor.kind !== "player") return reject("PLAYER_REQUIRED");
    const player = state.players.find((candidate) => candidate.playerId === actor.playerId);
    if (player === undefined) return reject("PLAYER_NOT_FOUND");
    if (player.roleAcknowledged) return reject("ROLE_ALREADY_ACKNOWLEDGED");

    const events: MafiaEvent[] = [{ type: "RoleAcknowledged", playerId: actor.playerId }];
    if (
      state.players.every(
        (candidate) => candidate.roleAcknowledged || candidate.playerId === actor.playerId,
      )
    ) {
      events.push({ type: "PhaseChanged", phase: "night", round: state.round });
    }
    return { accepted: true, events };
  }

  if (command.type === "EXPIRE_PHASE") {
    if (actor.kind !== "system") return reject("SYSTEM_REQUIRED");
    return {
      accepted: true,
      events: [
        ...state.players
          .filter((player) => !player.roleAcknowledged)
          .map<MafiaEvent>((player) => ({
            type: "RoleAcknowledged",
            playerId: player.playerId,
          })),
        { type: "PhaseChanged", phase: "night", round: state.round },
      ],
    };
  }

  return reject("COMMAND_NOT_AVAILABLE");
}

export function decideMafiaCommand(
  state: MafiaGameState,
  actor: ActorContext,
  command: MafiaCommand,
): Decision<MafiaEvent> {
  if (state.status === "ended") return reject("GAME_ENDED");
  if (state.phase === "role-reveal") return decideRoleReveal(state, actor, command);
  if (state.phase === "night") return decideNightCommand(state, actor, command);
  if (state.phase === "discussion") return decideDiscussionCommand(state, actor, command);
  if (state.phase === "voting") return decideVotingCommand(state, actor, command);
  return reject("COMMAND_NOT_AVAILABLE");
}

export function evolveMafiaEvent(
  state: MafiaGameState,
  event: SequencedEvent<MafiaEvent>,
): MafiaGameState {
  switch (event.type) {
    case "RoleAcknowledged":
      return {
        ...state,
        revision: event.revision,
        players: state.players.map((player) =>
          player.playerId === event.playerId ? { ...player, roleAcknowledged: true } : player,
        ),
      };
    case "PhaseChanged":
      return {
        ...state,
        revision: event.revision,
        phase: event.phase,
        round: event.round,
        publicEvents: [
          ...state.publicEvents,
          {
            revision: event.revision,
            round: event.round,
            kind: "phase-start",
            phase: event.phase,
          },
        ],
        ...(event.phase === "night"
          ? {
              nightActions: [],
              nightSkips: [],
              lawyerShields: [],
            }
          : {}),
        ...(event.phase === "voting" ? { votes: {} } : {}),
      };
    case "NightActionSubmitted":
      return {
        ...state,
        revision: event.revision,
        nightActions: [
          ...state.nightActions,
          {
            abilityId: event.abilityId,
            actorId: event.actorId,
            targetId: event.targetId,
          },
        ],
        players: state.players.map((player) =>
          player.playerId === event.actorId
            ? {
                ...player,
                usedAbilities: {
                  ...player.usedAbilities,
                  [event.abilityId]: (player.usedAbilities[event.abilityId] ?? 0) + 1,
                },
                lastTargets: { ...player.lastTargets, [event.abilityId]: event.targetId },
              }
            : player,
        ),
      };
    case "NightActionSkipped":
      return {
        ...state,
        revision: event.revision,
        nightSkips: [...state.nightSkips, event.actorId],
      };
    case "PrivateResultResolved":
      return {
        ...state,
        revision: event.revision,
        privateResults: {
          ...state.privateResults,
          [event.actorId]: [
            ...(state.privateResults[event.actorId] ?? []),
            {
              round: state.round,
              abilityId: event.abilityId,
              targetId: event.targetId,
              result: event.result,
            },
          ],
        },
      };
    case "LawyerShieldApplied":
      return {
        ...state,
        revision: event.revision,
        lawyerShields: state.lawyerShields.includes(event.targetId)
          ? state.lawyerShields
          : [...state.lawyerShields, event.targetId],
      };
    case "LawyerShieldConsumed":
      return {
        ...state,
        revision: event.revision,
        lawyerShields: state.lawyerShields.filter((playerId) => playerId !== event.targetId),
      };
    case "PlayerDied":
      return {
        ...state,
        revision: event.revision,
        players: state.players.map((player) =>
          player.playerId === event.playerId ? { ...player, alive: false } : player,
        ),
      };
    case "NightResolved":
      return {
        ...state,
        revision: event.revision,
        publicEvents: [
          ...state.publicEvents,
          {
            revision: event.revision,
            round: event.round,
            kind: "night-result",
            playerIds: [...event.diedPlayerIds],
          },
        ],
      };
    case "VoteCast":
      return {
        ...state,
        revision: event.revision,
        votes: { ...state.votes, [event.voterId]: event.targetId },
      };
    case "VoteResolved":
      return {
        ...state,
        revision: event.revision,
        publicEvents: [
          ...state.publicEvents,
          {
            revision: event.revision,
            round: event.round,
            kind: "vote-result",
            outcome: event.outcome,
            ...(event.targetId === undefined ? {} : { playerIds: [event.targetId] }),
          },
        ],
      };
    case "GameEnded":
      return {
        ...state,
        revision: event.revision,
        status: "ended",
        phase: "ended",
        winner: event.winner,
        publicEvents: [
          ...state.publicEvents,
          {
            revision: event.revision,
            round: state.round,
            kind: "game-ended",
            winner: event.winner,
          },
        ],
      };
  }
}
