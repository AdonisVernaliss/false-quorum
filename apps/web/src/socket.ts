import {
  PROTOCOL_VERSION,
  type ChatMessageDto,
  type ClientToServerEvents,
  type CommandAck,
  type GameCommand,
  type PlayerProjectionDto,
  type ServerToClientEvents,
  type SessionProjection,
} from "@false-quorum/protocol";
import { io, type Socket } from "socket.io-client";

type GameSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
const ACK_TIMEOUT_MS = 5_000;

export interface SocketHandlers {
  readonly onConnected: (connected: boolean) => void;
  readonly onProjection: (projection: PlayerProjectionDto) => void;
  readonly onSession: (projection: SessionProjection) => void;
  readonly onReplaced: () => void;
  readonly onSessionEnded: () => void;
  readonly onChat: (message: ChatMessageDto) => void;
  readonly onConnectionError: (code: string) => void;
}

export interface GameConnection {
  sendCommand(gameId: string, revision: number, command: GameCommand): Promise<CommandAck>;
  sendChat(gameId: string, message: string): Promise<CommandAck>;
  disconnect(): void;
}

export function connectGameSocket(handlers: SocketHandlers): GameConnection {
  const socket = io({ transports: ["websocket"], withCredentials: true }) as GameSocket;
  socket.on("connect", () => handlers.onConnected(true));
  socket.on("disconnect", () => handlers.onConnected(false));
  socket.on("connect_error", (error) => {
    handlers.onConnected(false);
    handlers.onConnectionError(error.message);
  });
  socket.on("session:projection", handlers.onSession);
  socket.on("game:projection", handlers.onProjection);
  socket.on("session:replaced", handlers.onReplaced);
  socket.on("session:ended", handlers.onSessionEnded);
  socket.on("chat:message", handlers.onChat);

  return {
    sendCommand(gameId, revision, command) {
      if (!socket.connected) return Promise.reject(new Error("SOCKET_DISCONNECTED"));
      return socket.timeout(ACK_TIMEOUT_MS).emitWithAck("game:command", {
        protocolVersion: PROTOCOL_VERSION,
        commandId: crypto.randomUUID(),
        gameId,
        expectedRevision: revision,
        command,
      });
    },
    sendChat(gameId, message) {
      if (!socket.connected) return Promise.reject(new Error("SOCKET_DISCONNECTED"));
      return socket.timeout(ACK_TIMEOUT_MS).emitWithAck("chat:send", {
        protocolVersion: PROTOCOL_VERSION,
        commandId: crypto.randomUUID(),
        gameId,
        message,
      });
    },
    disconnect() {
      socket.disconnect();
    },
  };
}
