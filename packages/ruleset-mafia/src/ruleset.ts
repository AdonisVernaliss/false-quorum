import type { RulesetDefinition } from "@false-quorum/engine";

import { getAllowedMafiaCommands } from "./allowed-commands.js";
import { decideMafiaCommand, evolveMafiaEvent } from "./apply-command.js";
import { MAFIA_RULESET_ID, MAFIA_RULESET_VERSION } from "./constants.js";
import { projectMafiaForPlayer } from "./project.js";
import type { MafiaCommand, MafiaEvent, MafiaGameState, PlayerProjection } from "./types.js";

export const mafiaV2: RulesetDefinition<
  MafiaGameState,
  MafiaCommand,
  MafiaEvent,
  PlayerProjection
> = {
  id: MAFIA_RULESET_ID,
  version: MAFIA_RULESET_VERSION,
  decide: decideMafiaCommand,
  evolve: evolveMafiaEvent,
  project: projectMafiaForPlayer,
  getAllowedCommands: getAllowedMafiaCommands,
};

export const classicMafiaV1 = mafiaV2;
