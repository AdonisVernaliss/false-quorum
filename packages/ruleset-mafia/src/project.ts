import type { PlayerId } from "@false-quorum/engine";

import { abilityIdsForPlayer } from "./night.js";
import type { MafiaGameState, PlayerProjection, PublicPlayer } from "./types.js";

function toPublicPlayer(player: MafiaGameState["players"][number]): PublicPlayer {
  return { playerId: player.playerId, seat: player.seat, alive: player.alive };
}

export function projectMafiaForPlayer(state: MafiaGameState, playerId: PlayerId): PlayerProjection {
  const player = state.players.find((candidate) => candidate.playerId === playerId);
  if (player === undefined) throw new Error("Player is not part of this game");

  const result =
    state.status === "ended" && state.winner !== null
      ? {
          winner: state.winner,
          roles: state.players.map(({ playerId: revealedPlayerId, roleId }) => ({
            playerId: revealedPlayerId,
            roleId,
          })),
        }
      : null;

  return {
    gameId: state.gameId,
    revision: state.revision,
    mode: state.mode,
    status: state.status,
    phase: state.phase,
    round: state.round,
    self: toPublicPlayer(player),
    players: state.players.map(toPublicPlayer),
    privateRole: player.alive
      ? {
          roleId: player.roleId,
          factionId: player.factionId,
          abilityIds: abilityIdsForPlayer(state, player.playerId),
          allyIds:
            player.factionId === "mafia"
              ? state.players
                  .filter(
                    (candidate) =>
                      candidate.factionId === "mafia" && candidate.playerId !== player.playerId,
                  )
                  .map((candidate) => candidate.playerId)
              : [],
        }
      : null,
    privateResults: player.alive
      ? (state.privateResults[player.playerId] ?? []).map((record) => ({ ...record }))
      : [],
    nightActionStatus:
      state.phase !== "night"
        ? null
        : state.nightActions.some((action) => action.actorId === player.playerId)
          ? "submitted"
          : state.nightSkips.includes(player.playerId)
            ? "skipped"
            : abilityIdsForPlayer(state, player.playerId).length > 0
              ? "pending"
              : "not-required",
    votes: { ...state.votes },
    publicEvents: state.publicEvents.map((event) => ({
      ...event,
      ...(event.playerIds === undefined ? {} : { playerIds: [...event.playerIds] }),
    })),
    result,
  };
}

export const projectClassicMafiaForPlayer = projectMafiaForPlayer;
