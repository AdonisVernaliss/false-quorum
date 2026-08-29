import type { PlayerId } from "@false-quorum/engine";

import type { MafiaGameState, PlayerProjection, PublicPlayer } from "./types.js";

function toPublicPlayer(player: MafiaGameState["players"][number]): PublicPlayer {
  return {
    playerId: player.playerId,
    seat: player.seat,
    alive: player.alive,
  };
}

export function projectClassicMafiaForPlayer(
  state: MafiaGameState,
  playerId: PlayerId,
): PlayerProjection {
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
    status: state.status,
    phase: state.phase,
    round: state.round,
    self: toPublicPlayer(player),
    players: state.players.map(toPublicPlayer),
    privateRole: player.alive
      ? {
          roleId: player.roleId,
          factionId: player.factionId,
          abilityId: player.abilityId,
        }
      : null,
    investigations:
      player.alive && player.roleId === "commissioner"
        ? (state.investigations[player.playerId] ?? []).map((record) => ({ ...record }))
        : [],
    result,
  };
}
