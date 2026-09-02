import type {
  ChatMessageRecord,
  FalseQuorumStore,
  GameCommandMutation,
  GameRecord,
  RoomRecord,
  SessionRecord,
  StoredCommandResult,
} from "./store.js";

function clone<Value>(value: Value): Value {
  return structuredClone(value);
}

export interface MemoryStore extends FalseQuorumStore {
  snapshot(): {
    readonly rooms: readonly RoomRecord[];
    readonly sessions: readonly SessionRecord[];
    readonly games: readonly GameRecord[];
    readonly commands: readonly StoredCommandResult[];
    readonly chatMessages: readonly ChatMessageRecord[];
  };
}

export function createMemoryStore(): MemoryStore {
  const rooms = new Map<string, RoomRecord>();
  const roomIdsByCode = new Map<string, string>();
  const sessions = new Map<string, SessionRecord>();
  const games = new Map<string, GameRecord>();
  const commands = new Map<string, StoredCommandResult>();
  const chatMessages = new Map<string, ChatMessageRecord>();

  const pruneSessions = (room: RoomRecord): void => {
    const members = new Set(room.members.map((member) => member.playerId));
    for (const [digest, session] of sessions) {
      if (session.roomId === room.roomId && !members.has(session.playerId)) sessions.delete(digest);
    }
  };

  return {
    createRoom(room) {
      if (rooms.has(room.roomId) || roomIdsByCode.has(room.code)) {
        return Promise.reject(new Error("ROOM_CODE_CONFLICT"));
      }
      rooms.set(room.roomId, clone(room));
      roomIdsByCode.set(room.code, room.roomId);
      return Promise.resolve();
    },
    getRoomById(roomId) {
      const room = rooms.get(roomId);
      return Promise.resolve(room === undefined ? null : clone(room));
    },
    getRoomByCode(code) {
      const roomId = roomIdsByCode.get(code);
      if (roomId === undefined) return Promise.resolve(null);
      const room = rooms.get(roomId);
      return Promise.resolve(room === undefined ? null : clone(room));
    },
    saveRoom(room) {
      if (!rooms.has(room.roomId)) return Promise.reject(new Error("ROOM_NOT_FOUND"));
      rooms.set(room.roomId, clone(room));
      pruneSessions(room);
      roomIdsByCode.set(room.code, room.roomId);
      return Promise.resolve();
    },
    touchRooms() {
      return Promise.resolve();
    },
    mutateRoom(roomId, mutate) {
      const current = rooms.get(roomId);
      if (current === undefined) return Promise.reject(new Error("ROOM_NOT_FOUND"));
      try {
        const updated = mutate(clone(current));
        rooms.set(roomId, clone(updated));
        pruneSessions(updated);
        roomIdsByCode.set(updated.code, roomId);
        return Promise.resolve(clone(updated));
      } catch (error) {
        return Promise.reject(
          error instanceof Error ? error : new Error("Room transaction failed"),
        );
      }
    },
    activateRoom(roomId, createGame) {
      const current = rooms.get(roomId);
      if (current === undefined) return Promise.reject(new Error("ROOM_NOT_FOUND"));
      try {
        const game = createGame(clone(current));
        if (games.has(game.gameId)) return Promise.reject(new Error("GAME_ALREADY_EXISTS"));
        const updated: RoomRecord = { ...current, status: "active", gameId: game.gameId };
        games.set(game.gameId, clone(game));
        rooms.set(roomId, clone(updated));
        return Promise.resolve({ room: clone(updated), game: clone(game) });
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error("Room activation failed"));
      }
    },
    saveSession(session) {
      if (
        !rooms.get(session.roomId)?.members.some((member) => member.playerId === session.playerId)
      ) {
        return Promise.reject(new Error("UNAUTHORIZED"));
      }
      sessions.set(session.tokenDigest, clone(session));
      return Promise.resolve();
    },
    getSessionByDigest(tokenDigest) {
      const session = sessions.get(tokenDigest);
      return Promise.resolve(session === undefined ? null : clone(session));
    },
    createGame(game) {
      if (games.has(game.gameId)) return Promise.reject(new Error("GAME_ALREADY_EXISTS"));
      games.set(game.gameId, clone(game));
      return Promise.resolve();
    },
    getGame(gameId) {
      const game = games.get(gameId);
      return Promise.resolve(game === undefined ? null : clone(game));
    },
    getGameSnapshot(gameId) {
      const game = games.get(gameId);
      if (game === undefined) return Promise.resolve(null);
      return Promise.resolve(
        clone({
          gameId: game.gameId,
          roomId: game.roomId,
          lifecycleStatus: game.lifecycleStatus,
          pauseRemainingMs: game.pauseRemainingMs,
          state: game.state,
        }),
      );
    },
    updateGameLifecycle(gameId, update) {
      const current = games.get(gameId);
      if (current === undefined) return Promise.reject(new Error("GAME_NOT_FOUND"));
      try {
        const lifecycle = update(clone(current));
        const updated = { ...current, ...lifecycle };
        games.set(gameId, clone(updated));
        return Promise.resolve(clone(updated));
      } catch (error) {
        return Promise.reject(
          error instanceof Error ? error : new Error("Game lifecycle transaction failed"),
        );
      }
    },
    saveChatMessage(message) {
      if (chatMessages.has(message.messageId)) return Promise.resolve(false);
      chatMessages.set(message.messageId, clone(message));
      return Promise.resolve(true);
    },
    listChatMessages(gameId) {
      const messages = [...chatMessages.values()]
        .filter((message) => message.gameId === gameId)
        .sort(
          (left, right) =>
            left.createdAt.localeCompare(right.createdAt) ||
            left.messageId.localeCompare(right.messageId),
        );
      return Promise.resolve(clone(messages));
    },
    processGameCommand(gameId, commandId, mutate) {
      const commandKey = `${gameId}:${commandId}`;
      const existing = commands.get(commandKey);
      if (existing !== undefined) {
        return Promise.resolve({ ...clone(existing), duplicate: true });
      }

      const current = games.get(gameId);
      if (current === undefined) return Promise.reject(new Error("GAME_NOT_FOUND"));
      let mutation: GameCommandMutation;
      try {
        mutation = mutate(clone(current));
      } catch (error) {
        return Promise.reject(
          error instanceof Error ? error : new Error("Game command transaction failed"),
        );
      }
      const storedResult: StoredCommandResult = { ...mutation.result, duplicate: false };

      games.set(gameId, {
        ...clone(current),
        lifecycleStatus: mutation.state.status === "ended" ? "completed" : current.lifecycleStatus,
        pauseRemainingMs: mutation.state.status === "ended" ? null : current.pauseRemainingMs,
        state: clone(mutation.state),
        events: [...current.events, ...clone(mutation.events)],
      });
      commands.set(commandKey, clone(storedResult));
      return Promise.resolve(storedResult);
    },
    snapshot() {
      return {
        rooms: clone([...rooms.values()]),
        sessions: clone([...sessions.values()]),
        games: clone([...games.values()]),
        commands: clone([...commands.values()]),
        chatMessages: clone([...chatMessages.values()]),
      };
    },
  };
}
