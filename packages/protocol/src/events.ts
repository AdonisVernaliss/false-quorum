import type { CommandAck, ErrorCode } from "./errors.js";
import type {
  ChatMessageInput,
  GameCommandEnvelope,
  PlayerProjectionDto,
  RoomDto,
} from "./schemas.js";

export interface SessionProjection {
  readonly playerId: string;
  readonly roomCode: string;
  readonly room: RoomDto;
  readonly game: PlayerProjectionDto | null;
  readonly messages: readonly ChatMessageDto[];
}

export interface ChatMessageDto {
  readonly messageId: string;
  readonly gameId: string;
  readonly playerId: string;
  readonly displayName: string;
  readonly body: string;
  readonly createdAt: string;
}

export interface ClientToServerEvents {
  "game:command"(envelope: GameCommandEnvelope, acknowledge: (result: CommandAck) => void): void;
  "chat:send"(message: ChatMessageInput, acknowledge: (result: CommandAck) => void): void;
}

export interface ServerToClientEvents {
  "session:projection"(projection: SessionProjection): void;
  "session:replaced"(): void;
  "session:ended"(): void;
  "game:projection"(projection: PlayerProjectionDto): void;
  "chat:message"(message: ChatMessageDto): void;
  "connection:state"(state: { readonly connected: boolean; readonly code?: ErrorCode }): void;
}
