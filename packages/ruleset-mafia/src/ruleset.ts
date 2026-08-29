import type { RulesetDefinition } from "@false-quorum/engine";

import { getAllowedMafiaCommands } from "./allowed-commands.js";
import { decideMafiaCommand, evolveMafiaEvent } from "./apply-command.js";
import { CLASSIC_MAFIA_RULESET_ID, CLASSIC_MAFIA_RULESET_VERSION } from "./constants.js";
import { projectClassicMafiaForPlayer } from "./project.js";
import type { MafiaCommand, MafiaEvent, MafiaGameState, PlayerProjection } from "./types.js";

export const classicMafiaV1: RulesetDefinition<
  MafiaGameState,
  MafiaCommand,
  MafiaEvent,
  PlayerProjection
> = {
  id: CLASSIC_MAFIA_RULESET_ID,
  version: CLASSIC_MAFIA_RULESET_VERSION,
  decide: decideMafiaCommand,
  evolve: evolveMafiaEvent,
  project: projectClassicMafiaForPlayer,
  getAllowedCommands: getAllowedMafiaCommands,
};
