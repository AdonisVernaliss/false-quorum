import type { GameCommand } from "@false-quorum/engine";

export interface BotTurnInput<Command extends GameCommand, Projection = unknown> {
  readonly projection: Projection;
  readonly allowedCommands: readonly Command[];
}

export interface BotProposal<Command extends GameCommand> {
  readonly command: Command | null;
  readonly message: string | null;
}

export interface BotController<Command extends GameCommand, Projection = unknown> {
  proposeTurn(input: BotTurnInput<Command, Projection>): Promise<BotProposal<Command>>;
}
