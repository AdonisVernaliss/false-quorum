import type { RoomDto } from "@false-quorum/protocol";
import { useState } from "react";

import type { TranslationKey } from "../i18n.js";

interface LobbyProps {
  readonly room: RoomDto;
  readonly playerId: string | null;
  readonly busy: boolean;
  readonly t: (key: TranslationKey) => string;
  readonly onReady: () => Promise<void>;
  readonly onFill: () => Promise<void>;
  readonly onStart: () => Promise<void>;
  readonly onReset: () => Promise<void>;
}

export function Lobby({ room, playerId, busy, t, onReady, onFill, onStart, onReset }: LobbyProps) {
  const [confirmReset, setConfirmReset] = useState(false);
  const isHost = playerId === room.hostPlayerId;
  const self = room.members.find((member) => member.playerId === playerId);
  const canFill = isHost && room.members.length < room.seatCount;
  const canStart =
    isHost &&
    room.members.length === room.seatCount &&
    room.members.every((member) => member.ready);

  return (
    <main className="lobby shell">
      <header className="room-header">
        <div>
          <p className="eyebrow">{t("room")}</p>
          <h1>{room.code}</h1>
        </div>
        <span className="seat-count">
          {room.members.length}/{room.seatCount}
        </span>
      </header>
      <div className="lobby-intro">
        <p className="lede">{t("waiting")}</p>
        <p>{t("lobbyBrief")}</p>
        <p className="room-rules">
          {t(room.mode === "classic" ? "classicMode" : "extendedMode")} · {room.seatCount}{" "}
          {t("players")}
        </p>
        <p className="room-rules">
          {t("roleSet")}: {t(room.mode === "classic" ? "classicRoles" : "extendedRoles")}
        </p>
      </div>
      <ol className="member-list">
        {Array.from({ length: room.seatCount }, (_, seat) => {
          const member = room.members.find((candidate) => candidate.seat === seat);
          return (
            <li
              key={seat}
              className={[
                member === undefined ? "empty" : "occupied",
                member?.ready ? "ready" : "",
                member?.playerId === playerId ? "self" : "",
                member?.playerId === room.hostPlayerId ? "host" : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <span className="seat-number">{String(seat + 1).padStart(2, "0")}</span>
              <span className="member-identity">
                <strong>{member?.displayName ?? t("emptySeat")}</strong>
                {member === undefined ? null : (
                  <small>
                    {member.playerId === room.hostPlayerId ? t("host") : ""}
                    {member.playerId === room.hostPlayerId && member.playerId === playerId
                      ? " · "
                      : ""}
                    {member.playerId === playerId ? t("you") : ""}
                  </small>
                )}
              </span>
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
      {isHost && room.members.length > 1 ? (
        <section className="lobby-reset panel">
          <p>{t("freshGameHint")}</p>
          <div className="control-actions">
            {confirmReset ? (
              <>
                <button
                  type="button"
                  className="danger"
                  disabled={busy}
                  onClick={() => void onReset().then(() => setConfirmReset(false))}
                >
                  {t("releaseSeats")}
                </button>
                <button type="button" disabled={busy} onClick={() => setConfirmReset(false)}>
                  {t("cancel")}
                </button>
              </>
            ) : (
              <button type="button" disabled={busy} onClick={() => setConfirmReset(true)}>
                {t("clearTable")}
              </button>
            )}
          </div>
        </section>
      ) : null}
      <div className="sticky-actions">
        {self?.ready === false ? (
          <button className="primary" type="button" disabled={busy} onClick={() => void onReady()}>
            {t("markReady")}
          </button>
        ) : null}
        {canFill ? (
          <button type="button" disabled={busy} onClick={() => void onFill()}>
            {t("fillSeats")}
          </button>
        ) : null}
        {canStart ? (
          <button className="primary" type="button" disabled={busy} onClick={() => void onStart()}>
            {t("startGame")}
          </button>
        ) : null}
      </div>
    </main>
  );
}
