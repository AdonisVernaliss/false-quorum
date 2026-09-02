import { randomUUID } from "node:crypto";

import { createEngine, type ActorContext } from "@false-quorum/engine";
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
    return this.applyPlayerCommand(session.playerId, session.roomId, input);
  }

  async applyPlayerCommand(
    playerId: string,
    roomId: string,
    input: GameCommandInput,
  ): Promise<StoredCommandResult> {
    const room = await this.store.getRoomById(roomId);
    if (
      room?.gameId !== input.gameId ||
      !room.members.some((member) => member.playerId === playerId)
    ) {
      throw new Error("UNAUTHORIZED");
    }
    return this.applyActorCommand({ kind: "player", playerId }, roomId, input);
  }

  async applySystemCommand(gameId: string, expectedRevision: number): Promise<StoredCommandResult> {
    return this.applyActorCommand({ kind: "system" }, null, {
      commandId: randomUUID(),
      gameId,
      expectedRevision,
      command: { type: "EXPIRE_PHASE" },
    });
  }

  private async applyActorCommand(
    actor: ActorContext,
    roomId: string | null,
    input: GameCommandInput,
  ): Promise<StoredCommandResult> {
    return this.queue.run(input.gameId, async () =>
      this.store.processGameCommand(input.gameId, input.commandId, (game) => {
        if (roomId !== null && game.roomId !== roomId) throw new Error("GAME_NOT_FOUND");
        if (game.lifecycleStatus !== "running") {
          return {
            result: {
              accepted: false,
              code: game.lifecycleStatus === "paused" ? "GAME_PAUSED" : "GAME_FINISHED",
              revision: game.state.revision,
              events: [],
            },
            state: game.state,
            events: [],
          };
        }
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

        const result = engine.applyCommand(game.state, actor, input.command);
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
