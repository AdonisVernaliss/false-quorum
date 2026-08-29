import { createSeededRandom, type GameId, type PlayerId } from "@false-quorum/engine";

import {
  CLASSIC_MAFIA_RULESET_ID,
  CLASSIC_MAFIA_RULESET_VERSION,
  roleAbility,
  roleFaction,
} from "./constants.js";
import { classicSixPreset } from "./preset.js";
import type { MafiaGameState } from "./types.js";

export interface CreateClassicMafiaGameInput {
  readonly gameId: GameId;
  readonly playerIds: readonly PlayerId[];
  readonly seed: string;
}

export function createClassicMafiaGame({
  gameId,
  playerIds,
  seed,
}: CreateClassicMafiaGameInput): MafiaGameState {
  if (playerIds.length !== classicSixPreset.seatCount) {
    throw new Error(`Classic Six requires exactly ${classicSixPreset.seatCount} players`);
  }

  if (new Set(playerIds).size !== playerIds.length) {
    throw new Error("Classic Six requires unique player IDs");
  }

  if (
    gameId.length === 0 ||
    seed.length === 0 ||
    playerIds.some((playerId) => playerId.length === 0)
  ) {
    throw new Error("Game ID, player IDs, and seed must not be empty");
  }

  const random = createSeededRandom(seed);
  const roles = random.shuffle(classicSixPreset.roles);

  return {
    gameId,
    rulesetId: CLASSIC_MAFIA_RULESET_ID,
    rulesetVersion: CLASSIC_MAFIA_RULESET_VERSION,
    revision: 0,
    status: "active",
    phase: "role-reveal",
    round: 1,
    randomState: random.state(),
    players: playerIds.map((playerId, index) => {
      const roleId = roles[index];
      if (roleId === undefined) throw new Error("Role assignment invariant failed");

      return {
        playerId,
        seat: index,
        roleId,
        factionId: roleFaction[roleId],
        abilityId: roleAbility[roleId],
        alive: true,
        roleAcknowledged: false,
        lastProtectedPlayerId: null,
      };
    }),
    nightActions: { kill: null, protect: null, investigate: null },
    nightSkips: [],
    investigations: {},
    votes: {},
    winner: null,
  };
}
