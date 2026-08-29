import type { RoomDto } from "@false-quorum/protocol";

import type { TranslationKey } from "../i18n.js";

interface LobbyProps {
  readonly room: RoomDto;
  readonly playerId: string | null;
  readonly t: (key: TranslationKey) => string;
  readonly onReady: () => Promise<void>;
  readonly onFill: () => Promise<void>;
  readonly onStart: () => Promise<void>;
}

export function Lobby({ room, playerId, t, onReady, onFill, onStart }: LobbyProps) {
  const isHost = playerId === room.hostPlayerId;
  const self = room.members.find((member) => member.playerId === playerId);
  const canFill = isHost && room.members.length === 5;
  const canStart =
    isHost && room.members.length === 6 && room.members.every((member) => member.ready);

  return (
    <main className="lobby shell">
      <header className="room-header">
        <div>
          <p className="eyebrow">{t("room")}</p>
          <h1>{room.code}</h1>
        </div>
        <span className="seat-count">{room.members.length}/6</span>
      </header>
      <p className="lede">{t("waiting")}</p>
      <ol className="member-list">
        {Array.from({ length: 6 }, (_, seat) => {
          const member = room.members.find((candidate) => candidate.seat === seat);
          return (
            <li key={seat} className={member === undefined ? "empty" : ""}>
              <span className="seat-number">{String(seat + 1).padStart(2, "0")}</span>
              <span>{member?.displayName ?? "—"}</span>
              {member === undefined ? null : (
                <span className={`status-dot ${member.ready ? "ready" : ""}`}>
                  {member.controller === "bot"
                    ? t("bot")
                    : member.ready
                      ? t("ready")
                      : t("notReady")}
                </span>
              )}
            </li>
          );
        })}
      </ol>
      <div className="sticky-actions">
        {self?.ready === false ? (
          <button className="primary" type="button" onClick={() => void onReady()}>
            {t("markReady")}
          </button>
        ) : null}
        {canFill ? (
          <button type="button" onClick={() => void onFill()}>
            {t("fillSeat")}
          </button>
        ) : null}
        {canStart ? (
          <button className="primary" type="button" onClick={() => void onStart()}>
            {t("startGame")}
          </button>
        ) : null}
      </div>
    </main>
  );
}
