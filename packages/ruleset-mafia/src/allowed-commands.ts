import type { PlayerId } from "@false-quorum/engine";

import { abilityIdsForPlayer, validateAbilityTarget } from "./night.js";
import type { MafiaCommand, MafiaGameState } from "./types.js";

export function getAllowedMafiaCommands(
  state: MafiaGameState,
  playerId: PlayerId,
): readonly MafiaCommand[] {
  const player = state.players.find((candidate) => candidate.playerId === playerId);
  if (state.status === "ended" || player === undefined || !player.alive) return [];

  if (state.phase === "role-reveal" && !player.roleAcknowledged) {
    return [{ type: "ACKNOWLEDGE_ROLE" }];
  }

  if (state.phase === "night") {
    const submitted =
      state.nightActions.some((action) => action.actorId === playerId) ||
      state.nightSkips.includes(playerId);
    const abilityIds = abilityIdsForPlayer(state, playerId);
    if (submitted || abilityIds.length === 0) return [];

    return [
      ...abilityIds.flatMap<MafiaCommand>((abilityId) =>
        state.players
          .filter(
            (target) => validateAbilityTarget(state, playerId, abilityId, target.playerId) === null,
          )
          .map((target) => ({
            type: "USE_ABILITY",
            abilityId,
            targetId: target.playerId,
          })),
      ),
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
