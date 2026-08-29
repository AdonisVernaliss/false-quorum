import type { ChatMessageDto, GameCommand, PlayerProjectionDto } from "@false-quorum/protocol";
import { useEffect, useMemo, useState, type FormEvent } from "react";

import type { Locale, TranslationKey } from "../i18n.js";

interface GameViewProps {
  readonly projection: PlayerProjectionDto;
  readonly locale: Locale;
  readonly t: (key: TranslationKey) => string;
  readonly messages: readonly ChatMessageDto[];
  readonly onCommand: (command: GameCommand) => Promise<void>;
  readonly onChat: (message: string) => Promise<boolean>;
}

function commandLabel(
  command: GameCommand,
  projection: PlayerProjectionDto,
  t: (key: TranslationKey) => string,
): string {
  if (command.type === "ACKNOWLEDGE_ROLE") return t("confirmRole");
  if (command.type === "SKIP_ACTION") return t("skip");
  const target = projection.players.find((player) => player.playerId === command.targetId);
  const targetName = target?.displayName ?? t("target");
  if (command.type === "CAST_VOTE") return `${t("vote")}: ${targetName}`;
  return `${t(command.abilityId)}: ${targetName}`;
}

function useCountdown(deadline: string | null): string | null {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (deadline === null) return undefined;
    const handle = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(handle);
  }, [deadline]);
  if (deadline === null) return null;
  const remaining = Math.max(0, Math.ceil((new Date(deadline).getTime() - now) / 1_000));
  return `${String(Math.floor(remaining / 60)).padStart(2, "0")}:${String(remaining % 60).padStart(2, "0")}`;
}

export function GameView({ projection, locale, t, messages, onCommand, onChat }: GameViewProps) {
  const [roleRevealed, setRoleRevealed] = useState(false);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const countdown = useCountdown(projection.phaseEndsAt);
  const phaseKey = projection.phase === "role-reveal" ? "roleReveal" : projection.phase;
  const roleKey = projection.privateRole?.roleId;
  const roleName = roleKey === undefined ? null : t(roleKey);
  const playerNames = useMemo(
    () => new Map(projection.players.map((player) => [player.playerId, player.displayName])),
    [projection.players],
  );

  const submitChat = (event: FormEvent): void => {
    event.preventDefault();
    const body = message.trim();
    if (body.length === 0 || sending) return;
    setSending(true);
    void onChat(body)
      .then((accepted) => {
        if (accepted) setMessage("");
      })
      .finally(() => setSending(false));
  };

  if (projection.phase === "role-reveal" && !roleRevealed) {
    return (
      <main className="sealed shell">
        <p className="eyebrow">{t("confidential")}</p>
        <h1>{t("sealedDossier")}</h1>
        <div className="seal" aria-hidden="true">
          <span>FQ</span>
        </div>
        <p>{t("tagline")}</p>
        <button className="primary" type="button" onClick={() => setRoleRevealed(true)}>
          {t("revealRole")}
        </button>
      </main>
    );
  }

  return (
    <main className={`game shell phase-${projection.phase}`}>
      <header className="phase-header">
        <div>
          <p className="eyebrow">{t("phase")}</p>
          <h1>{t(phaseKey)}</h1>
        </div>
        <div className="timer" aria-label={t("phase")}>
          {countdown ?? t("waitingDeadline")}
        </div>
      </header>
      <p className="round">
        {t("round")} {projection.round}
      </p>

      {roleName === null ? null : (
        <section className={`dossier panel role-${roleKey ?? "unknown"}`}>
          <div className="role-mark" aria-hidden="true">
            {roleKey === "commissioner"
              ? "C"
              : roleKey === "doctor"
                ? "+"
                : roleKey === "mafia"
                  ? "M"
                  : "I"}
          </div>
          <div>
            <p className="eyebrow">{t("dossier")}</p>
            <h2>{roleName}</h2>
            <p className="faction">
              {projection.privateRole?.factionId === "town" ? t("town") : t("mafia")}
            </p>
          </div>
          {projection.investigations.length === 0 ? (
            <small>{t("noInvestigation")}</small>
          ) : (
            <ul>
              {projection.investigations.map((record) => (
                <li key={`${record.round}:${record.targetId}`}>
                  {playerNames.get(record.targetId)} — {record.result}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="table panel" aria-label={t("table")}>
        {projection.players.map((player) => (
          <article
            className={[
              "player",
              player.alive ? "" : "dead",
              player.connected ? "connected" : "offline",
              player.playerId === projection.self.playerId ? "self" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            key={player.playerId}
          >
            <span className="seat-number">{String(player.seat + 1).padStart(2, "0")}</span>
            <strong>{player.displayName}</strong>
            <small>
              {player.alive ? t("alive") : t("dead")}
              {player.controller === "bot" ? ` · ${t("bot")}` : ""}
            </small>
            <span className="presence">{player.connected ? t("connected") : t("offline")}</span>
          </article>
        ))}
      </section>

      {projection.result === null ? null : (
        <section className="result panel">
          <p className="eyebrow">{t("winner")}</p>
          <h2>{projection.result.winner === "town" ? t("town") : t("mafia")}</h2>
          <ol>
            {projection.result.roles.map((role) => (
              <li key={role.playerId}>
                {playerNames.get(role.playerId)} — {t(role.roleId)}
              </li>
            ))}
          </ol>
        </section>
      )}

      {projection.phase === "discussion" ? (
        <section className="protocol panel">
          <p className="eyebrow">{t("protocol")}</p>
          <div className="messages" aria-live="polite">
            {messages.map((item) => (
              <p key={item.messageId}>
                <strong>{item.displayName}</strong> {item.body}
              </p>
            ))}
          </div>
          <form onSubmit={submitChat}>
            <label>
              <span className="sr-only">{t("message")}</span>
              <input
                maxLength={500}
                placeholder={t("message")}
                value={message}
                onChange={(event) => setMessage(event.target.value)}
              />
            </label>
            <button type="submit" disabled={sending}>
              {t("send")}
            </button>
          </form>
        </section>
      ) : null}

      {projection.allowedCommands.length === 0 ? null : (
        <section className="action-sheet">
          <p className="eyebrow">{t("actions")}</p>
          <div className="action-grid">
            {projection.allowedCommands.map((command) => {
              const label = commandLabel(command, projection, t);
              return (
                <button
                  className="primary"
                  key={JSON.stringify(command)}
                  type="button"
                  aria-label={label}
                  onClick={() => void onCommand(command)}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </section>
      )}
      <footer>{locale.toUpperCase()} · FALSE QUORUM</footer>
    </main>
  );
}
