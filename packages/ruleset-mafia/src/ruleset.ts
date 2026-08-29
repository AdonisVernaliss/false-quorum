import type { RulesetDefinition } from "@false-quorum/engine";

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
  decide() {
    return { accepted: false, code: "COMMAND_NOT_AVAILABLE" };
  },
  evolve() {
    throw new Error("Classic Mafia does not yet define mechanical events");
  },
  project: projectClassicMafiaForPlayer,
  getAllowedCommands() {
    return [];
  },
};
