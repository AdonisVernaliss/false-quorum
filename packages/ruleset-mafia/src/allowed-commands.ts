import type { PlayerId } from "@false-quorum/engine";

import type { MafiaAbilityId } from "./constants.js";
import { nightActionForAbility } from "./night.js";
import type { MafiaCommand, MafiaGameState } from "./types.js";

function allowedTargets(
  state: MafiaGameState,
  playerId: PlayerId,
  abilityId: MafiaAbilityId,
): readonly PlayerId[] {
  const player = state.players.find((candidate) => candidate.playerId === playerId);
  return state.players
    .filter((target) => {
      if (!target.alive) return false;
      if ((abilityId === "kill" || abilityId === "investigate") && target.playerId === playerId) {
        return false;
      }
      if (abilityId === "protect" && target.playerId === player?.lastProtectedPlayerId)
        return false;
      return true;
    })
    .map((target) => target.playerId);
}

export function getAllowedMafiaCommands(
  state: MafiaGameState,
  playerId: PlayerId,
): readonly MafiaCommand[] {
  const player = state.players.find((candidate) => candidate.playerId === playerId);
  if (state.status === "ended" || player === undefined || !player.alive) return [];

  if (state.phase === "role-reveal" && !player.roleAcknowledged) {
    return [{ type: "ACKNOWLEDGE_ROLE" }];
  }

  if (
    state.phase === "night" &&
    player.abilityId !== null &&
    nightActionForAbility(state.nightActions, player.abilityId) === null &&
    !state.nightSkips.includes(player.playerId)
  ) {
    return [
      ...allowedTargets(state, player.playerId, player.abilityId).map<MafiaCommand>((targetId) => ({
        type: "USE_ABILITY",
        abilityId: player.abilityId as MafiaAbilityId,
        targetId,
      })),
      { type: "SKIP_ACTION" },
    ];
  }

  if (state.phase === "voting") {
    return state.players
      .filter((target) => target.alive)
      .map((target) => ({ type: "CAST_VOTE", targetId: target.playerId }));
  }

  return [];
}
