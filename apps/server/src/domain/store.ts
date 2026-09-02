import type { SequencedEvent } from "@false-quorum/engine";
import type { MafiaEvent, MafiaGameState, MafiaMode } from "@false-quorum/ruleset-mafia";

export interface RoomMemberRecord {
  readonly playerId: string;
  readonly displayName: string;
  readonly seat: number;
  readonly ready: boolean;
  readonly controller: "human" | "bot";
}

export interface RoomRecord {
  readonly roomId: string;
  readonly code: string;
  readonly hostPlayerId: string;
  readonly mode: MafiaMode;
  readonly seatCount: number;
  readonly status: "lobby" | "active";
  readonly passwordHash: string | null;
  readonly members: readonly RoomMemberRecord[];
  readonly gameId: string | null;
}

export interface SessionRecord {
  readonly tokenDigest: string;
  readonly playerId: string;
  readonly roomId: string;
  readonly createdAt: string;
}

export interface ChatMessageRecord {
  readonly messageId: string;
  readonly gameId: string;
  readonly playerId: string;
  readonly body: string;
  readonly createdAt: string;
}

export interface GameSnapshot {
  readonly gameId: string;
  readonly roomId: string;
  readonly lifecycleStatus: "running" | "paused" | "completed" | "aborted";
  readonly pauseRemainingMs: number | null;
  readonly state: MafiaGameState;
}

export interface GameRecord extends GameSnapshot {
  readonly initialState: MafiaGameState;
  readonly events: readonly SequencedEvent<MafiaEvent>[];
}

export interface StoredCommandResult {
  readonly accepted: boolean;
  readonly code: string | null;
  readonly revision: number;
  readonly events: readonly SequencedEvent<MafiaEvent>[];
  readonly duplicate: boolean;
}

export interface GameCommandMutation {
  readonly result: Omit<StoredCommandResult, "duplicate">;
  readonly state: MafiaGameState;
  readonly events: readonly SequencedEvent<MafiaEvent>[];
}

export interface FalseQuorumStore {
  createRoom(room: RoomRecord): Promise<void>;
  getRoomById(roomId: string): Promise<RoomRecord | null>;
  getRoomByCode(code: string): Promise<RoomRecord | null>;
  touchRooms(roomIds: readonly string[], now?: Date): Promise<void>;
  saveRoom(room: RoomRecord): Promise<void>;
  mutateRoom(roomId: string, mutate: (room: RoomRecord) => RoomRecord): Promise<RoomRecord>;
  activateRoom(
    roomId: string,
    createGame: (room: RoomRecord) => GameRecord,
  ): Promise<{ readonly room: RoomRecord; readonly game: GameRecord }>;
  saveSession(session: SessionRecord): Promise<void>;
  getSessionByDigest(tokenDigest: string): Promise<SessionRecord | null>;
  createGame(game: GameRecord): Promise<void>;
  getGame(gameId: string): Promise<GameRecord | null>;
  getGameSnapshot(gameId: string): Promise<GameSnapshot | null>;
  updateGameLifecycle(
    gameId: string,
    update: (game: GameSnapshot) => Pick<GameSnapshot, "lifecycleStatus" | "pauseRemainingMs">,
  ): Promise<GameSnapshot>;
  saveChatMessage(message: ChatMessageRecord): Promise<boolean>;
  listChatMessages(gameId: string): Promise<readonly ChatMessageRecord[]>;
  processGameCommand(
    gameId: string,
    commandId: string,
    mutate: (game: GameSnapshot) => GameCommandMutation,
  ): Promise<StoredCommandResult>;
}
