import { createSeededRandom, type GameCommand } from "@false-quorum/engine";

import type { BotController } from "./types.js";

export function createFallbackBot<Command extends GameCommand, Projection = unknown>(
  seed: string,
): BotController<Command, Projection> {
  const random = createSeededRandom(seed);

  return {
    proposeTurn({ allowedCommands }) {
      if (allowedCommands.length === 0) {
        return Promise.resolve({ command: null, message: null });
      }

      const acknowledgement = allowedCommands.find(
        (command) => command.type === "ACKNOWLEDGE_ROLE",
      );
      if (acknowledgement !== undefined) {
        return Promise.resolve({ command: acknowledgement, message: null });
      }

      const actionable = allowedCommands.filter((command) => command.type !== "SKIP_ACTION");
      const candidates = actionable.length > 0 ? actionable : allowedCommands;
      const command = candidates[random.nextInt(candidates.length)];
      if (command === undefined) throw new Error("Legal command selection invariant failed");

      return Promise.resolve({ command, message: null });
    },
  };
}
