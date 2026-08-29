import type { CommandAck, ErrorCode } from "./errors.js";
import type { ChatMessageInput, GameCommandEnvelope, PlayerProjectionDto } from "./schemas.js";

export interface SessionProjection {
  readonly playerId: string;
  readonly roomCode: string;
  readonly game: PlayerProjectionDto | null;
}

export interface ClientToServerEvents {
  "game:command"(envelope: GameCommandEnvelope, acknowledge: (result: CommandAck) => void): void;
  "chat:send"(message: ChatMessageInput, acknowledge: (result: CommandAck) => void): void;
}

export interface ServerToClientEvents {
  "session:projection"(projection: SessionProjection): void;
  "session:replaced"(): void;
  "game:projection"(projection: PlayerProjectionDto): void;
  "connection:state"(state: { readonly connected: boolean; readonly code?: ErrorCode }): void;
}
