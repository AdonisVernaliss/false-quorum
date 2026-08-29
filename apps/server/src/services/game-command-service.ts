import { createEngine } from "@false-quorum/engine";
import { classicMafiaV1, type MafiaCommand } from "@false-quorum/ruleset-mafia";

import type { FalseQuorumStore, StoredCommandResult } from "../domain/store.js";
import type { GameQueue } from "./game-queue.js";
import { SessionService } from "./session-service.js";

const engine = createEngine(classicMafiaV1);

export interface GameCommandInput {
  readonly commandId: string;
  readonly gameId: string;
  readonly expectedRevision: number;
  readonly command: MafiaCommand;
}

export class GameCommandService {
  private readonly sessions: SessionService;

  constructor(
    private readonly store: FalseQuorumStore,
    private readonly queue: GameQueue,
  ) {
    this.sessions = new SessionService(store);
  }

  async applyGameCommand(token: string, input: GameCommandInput): Promise<StoredCommandResult> {
    const session = await this.sessions.resumeSession(token);
    return this.queue.run(input.gameId, async () =>
      this.store.processGameCommand(input.gameId, input.commandId, (game) => {
        if (game.roomId !== session.roomId) throw new Error("GAME_NOT_FOUND");
        if (game.state.revision !== input.expectedRevision) {
          return {
            result: {
              accepted: false,
              code: "REVISION_CONFLICT",
              revision: game.state.revision,
              events: [],
            },
            state: game.state,
            events: [],
          };
        }

        const result = engine.applyCommand(
          game.state,
          { kind: "player", playerId: session.playerId },
          input.command,
        );
        if (!result.accepted) {
          return {
            result: {
              accepted: false,
              code: result.code,
              revision: game.state.revision,
              events: [],
            },
            state: game.state,
            events: [],
          };
        }

        const events: readonly (typeof result.events)[number][] = result.events;
        return {
          result: {
            accepted: true,
            code: null,
            revision: result.state.revision,
            events,
          },
          state: result.state,
          events,
        };
      }),
    );
  }
}
