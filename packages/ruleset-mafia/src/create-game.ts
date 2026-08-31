import { createSeededRandom, type GameId, type PlayerId } from "@false-quorum/engine";

import {
  MAFIA_RULESET_ID,
  MAFIA_RULESET_VERSION,
  roleFaction,
  type MafiaMode,
} from "./constants.js";
import { presetForMode } from "./preset.js";
import type { MafiaGameState } from "./types.js";

export interface CreateMafiaGameInput {
  readonly gameId: GameId;
  readonly mode: MafiaMode;
  readonly playerIds: readonly PlayerId[];
  readonly seed: string;
}

export interface CreateClassicMafiaGameInput extends Omit<CreateMafiaGameInput, "mode"> {}

export function createMafiaGame({
  gameId,
  mode,
  playerIds,
  seed,
}: CreateMafiaGameInput): MafiaGameState {
  const preset = presetForMode(mode, playerIds.length);

  if (new Set(playerIds).size !== playerIds.length) {
    throw new Error("Mafia requires unique player IDs");
  }
  if (
    gameId.length === 0 ||
    seed.length === 0 ||
    playerIds.some((playerId) => playerId.length === 0)
  ) {
    throw new Error("Game ID, player IDs, and seed must not be empty");
  }

  const random = createSeededRandom(seed);
  const roles = random.shuffle(preset.roles);

  return {
    gameId,
    rulesetId: MAFIA_RULESET_ID,
    rulesetVersion: MAFIA_RULESET_VERSION,
    revision: 0,
    mode,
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
        alive: true,
        roleAcknowledged: false,
        usedAbilities: {},
        lastTargets: {},
      };
    }),
    nightActions: [],
    nightSkips: [],
    privateResults: {},
    lawyerShields: [],
    votes: {},
    publicEvents: [{ revision: 0, round: 1, kind: "phase-start", phase: "role-reveal" }],
    winner: null,
  };
}

export function createClassicMafiaGame(input: CreateClassicMafiaGameInput): MafiaGameState {
  return createMafiaGame({ ...input, mode: "classic" });
}
