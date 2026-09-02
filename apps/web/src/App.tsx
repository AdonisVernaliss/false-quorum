import type {
  ChatMessageDto,
  GameCommand,
  PlayerProjectionDto,
  RoomDto,
} from "@false-quorum/protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import * as api from "./api.js";
import { GameView } from "./components/GameView.js";
import { Landing } from "./components/Landing.js";
import { Lobby } from "./components/Lobby.js";
import { translate, type Locale, type TranslationKey } from "./i18n.js";
import { connectGameSocket, type GameConnection } from "./socket.js";

export interface AppProps {
  readonly initialRoom?: RoomDto | null;
  readonly initialProjection?: PlayerProjectionDto | null;
  readonly initialConnected?: boolean;
}

function storedLocale(): Locale {
  const storage = typeof window === "undefined" ? null : window.localStorage;
  const value = typeof storage?.getItem === "function" ? storage.getItem("fq-locale") : null;
  return value === "ru" || value === "de" ? value : "en";
}

function errorTranslationKey(error: unknown): TranslationKey {
  if (!(error instanceof api.ApiRequestError)) return "connectionError";
  switch (error.code) {
    case "ORIGIN_NOT_ALLOWED":
      return "originError";
    case "ROOM_FULL":
    case "ROOM_NOT_FOUND":
    case "ROOM_UNAVAILABLE":
      return "roomUnavailable";
    case "UNAUTHORIZED":
      return "sessionExpired";
    case "RATE_LIMITED":
      return "rateLimited";
    case "PLAYERS_NOT_READY":
      return "playersNotReady";
    case "GAME_NOT_RUNNING":
    case "GAME_NOT_PAUSED":
    case "GAME_NOT_FINISHED":
      return "gameControlError";
    default:
      return "connectionError";
  }
}

export function App({ initialRoom, initialProjection, initialConnected = true }: AppProps) {
  const networkEnabled = initialRoom === undefined && initialProjection === undefined;
  const [locale, setLocale] = useState<Locale>(storedLocale);
  const [room, setRoom] = useState<RoomDto | null>(initialRoom ?? null);
  const [projection, setProjection] = useState<PlayerProjectionDto | null>(
    initialProjection ?? null,
  );
  const [playerId, setPlayerId] = useState<string | null>(initialProjection?.self.playerId ?? null);
  const [connected, setConnected] = useState(initialConnected);
  const [replaced, setReplaced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState(networkEnabled);
  const [notice, setNotice] = useState<TranslationKey | null>(null);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [messages, setMessages] = useState<ChatMessageDto[]>([]);
  const connection = useRef<GameConnection | null>(null);
  const clearSession = useCallback((message: TranslationKey) => {
    connection.current?.disconnect();
    connection.current = null;
    setRoom(null);
    setProjection(null);
    setPlayerId(null);
    setMessages([]);
    setReplaced(false);
    setError(null);
    setNotice(message);
  }, []);
  const t = useMemo(
    () =>
      (key: TranslationKey): string =>
        translate(locale, key),
    [locale],
  );

  const changeLocale = (next: Locale): void => {
    if (typeof window.localStorage?.setItem === "function") {
      window.localStorage.setItem("fq-locale", next);
    }
    setLocale(next);
  };

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    if (!networkEnabled) return;
    let cancelled = false;
    void api.restoreSession().then((session) => {
      if (cancelled) return;
      if (session !== null) {
        setRoom(session.room);
        setPlayerId(session.playerId);
      }
      setRestoring(false);
    });
    return () => {
      cancelled = true;
    };
  }, [networkEnabled]);

  useEffect(() => {
    if (!networkEnabled || room === null) return;
    connection.current?.disconnect();
    connection.current = connectGameSocket({
      onConnected: setConnected,
      onProjection: setProjection,
      onSession(session) {
        setError(null);
        setPlayerId(session.playerId);
        setRoom(session.room);
        setMessages([...session.messages]);
        setProjection(session.game);
      },
      onReplaced() {
        setReplaced(true);
        setConnected(false);
      },
      onSessionEnded() {
        clearSession("seatReleased");
      },
      onChat(message) {
        setMessages((current) => [...current, message]);
      },
      onConnectionError(code) {
        if (code === "UNAUTHORIZED") clearSession("sessionExpired");
        else setError("connectionError");
      },
    });
    return () => {
      connection.current?.disconnect();
      connection.current = null;
    };
  }, [clearSession, networkEnabled, room?.roomId]);

  const run = async (task: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await task();
    } catch (caught) {
      setError(errorTranslationKey(caught));
    } finally {
      setBusy(false);
    }
  };

  const create = (input: {
    displayName: string;
    mode: "classic" | "extended";
    seatCount: number;
    password?: string;
  }): Promise<void> =>
    run(async () => {
      setRoom(await api.createRoom(input));
    });
  const join = (input: {
    displayName: string;
    roomCode: string;
    password?: string;
  }): Promise<void> =>
    run(async () => {
      setRoom(await api.joinRoom(input));
    });

  const sendCommand = async (command: GameCommand): Promise<boolean> => {
    if (!connected || projection === null || connection.current === null) {
      setError("connectionError");
      return false;
    }
    try {
      const result = await connection.current.sendCommand(
        projection.gameId,
        projection.revision,
        command,
      );
      setError(result.accepted ? null : "commandRejected");
      return result.accepted;
    } catch {
      setError("connectionError");
      return false;
    }
  };

  const sendChat = async (message: string): Promise<boolean> => {
    if (!connected || connection.current === null || projection === null) {
      setError("connectionError");
      return false;
    }
    try {
      const result = await connection.current.sendChat(projection.gameId, message);
      setError(result.accepted ? null : "commandRejected");
      return result.accepted;
    } catch {
      setError("connectionError");
      return false;
    }
  };

  return (
    <div className="app-frame">
      <nav className="utility" aria-label="Language">
        {(["EN", "RU", "DE"] as const).map((label) => (
          <button
            className={locale === label.toLowerCase() ? "active" : ""}
            key={label}
            type="button"
            aria-label={label}
            onClick={() => changeLocale(label.toLowerCase() as Locale)}
          >
            {label}
          </button>
        ))}
      </nav>
      {!connected && room !== null ? (
        <div className="connection-banner" role="status">
          {replaced ? t("replaced") : t("reconnecting")}
        </div>
      ) : null}
      {error === null ? null : (
        <div className="error-banner" role="alert">
          {t(error)}
        </div>
      )}
      {notice === null ? null : (
        <div className="session-notice" role="status">
          {t(notice)}
        </div>
      )}

      {room === null ? (
        <Landing t={t} busy={busy || restoring} onCreate={create} onJoin={join} />
      ) : projection === null ? (
        <Lobby
          room={room}
          playerId={playerId}
          busy={busy || !connected}
          t={t}
          onReset={() =>
            run(async () => {
              await api.newGame(room.code);
            })
          }
          onReady={() =>
            run(async () => {
              await api.setReady(room.code, true);
            })
          }
          onFill={() =>
            run(async () => {
              await api.fillSeat(room.code);
            })
          }
          onStart={() =>
            run(async () => {
              await api.startGame(room.code);
            })
          }
        />
      ) : (
        <GameView
          projection={projection}
          locale={locale}
          t={t}
          messages={messages}
          isHost={playerId === room.hostPlayerId}
          busy={busy}
          onCommand={sendCommand}
          onChat={sendChat}
          onPause={() =>
            run(async () => {
              await api.pauseGame(room.code);
            })
          }
          onResume={() =>
            run(async () => {
              await api.resumeGame(room.code);
            })
          }
          onFinish={() =>
            run(async () => {
              await api.finishGame(room.code);
            })
          }
          onNewGame={() =>
            run(async () => {
              await api.newGame(room.code);
            })
          }
        />
      )}
    </div>
  );
}
