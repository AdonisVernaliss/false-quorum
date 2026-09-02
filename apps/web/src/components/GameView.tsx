import type { ChatMessageDto, GameCommand, PlayerProjectionDto } from "@false-quorum/protocol";
import { useEffect, useMemo, useState, type FormEvent } from "react";

import type { Locale, TranslationKey } from "../i18n.js";

interface GameViewProps {
  readonly projection: PlayerProjectionDto;
  readonly locale: Locale;
  readonly t: (key: TranslationKey) => string;
  readonly messages: readonly ChatMessageDto[];
  readonly isHost: boolean;
  readonly busy: boolean;
  readonly onCommand: (command: GameCommand) => Promise<boolean>;
  readonly onChat: (message: string) => Promise<boolean>;
  readonly onPause: () => Promise<void>;
  readonly onResume: () => Promise<void>;
  readonly onFinish: () => Promise<void>;
  readonly onNewGame: () => Promise<void>;
}

function phaseKey(phase: PlayerProjectionDto["phase"]): TranslationKey {
  return phase === "role-reveal" ? "roleReveal" : phase;
}

function phaseIntroKey(phase: PlayerProjectionDto["phase"]): TranslationKey {
  const keys: Record<PlayerProjectionDto["phase"], TranslationKey> = {
    "role-reveal": "roleRevealIntro",
    night: "nightIntro",
    discussion: "discussionIntro",
    voting: "votingIntro",
    ended: "endedIntro",
  };
  return keys[phase];
}

function factionName(
  faction: "town" | "mafia" | "maniac" | "draw",
  t: (key: TranslationKey) => string,
): string {
  if (faction === "town" || faction === "mafia" || faction === "draw") return t(faction);
  return t("maniacFaction");
}

function resultLabel(
  result: PlayerProjectionDto["privateResults"][number]["result"],
  t: (key: TranslationKey) => string,
): string {
  const keys: Record<typeof result, TranslationKey> = {
    THREAT: "threat",
    NOT_THREAT: "notThreat",
    COMMISSIONER: "commissionerFound",
    NOT_COMMISSIONER: "commissionerNotFound",
  };
  return t(keys[result]);
}

function roleMark(
  roleId: PlayerProjectionDto["privateRole"] extends infer Role
    ? Role extends { roleId: infer Id }
      ? Id
      : never
    : never,
): string {
  const marks: Record<string, string> = {
    bodyguard: "B",
    civilian: "I",
    commissioner: "C",
    doctor: "+",
    don: "D",
    escort: "E",
    lawyer: "L",
    mafia: "M",
    maniac: "X",
  };
  return marks[roleId] ?? "?";
}

function useCountdown(
  deadline: string | null,
  durationSeconds: number | null,
): { label: string | null; progress: number; remaining: number | null; expired: boolean } {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (deadline === null) return undefined;
    const handle = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(handle);
  }, [deadline]);
  if (deadline === null) return { label: null, progress: 0, remaining: null, expired: false };
  const remaining = Math.max(0, Math.ceil((new Date(deadline).getTime() - now) / 1_000));
  const progress =
    durationSeconds === null ? 0 : Math.max(0, Math.min(1, remaining / durationSeconds));
  return {
    label: `${String(Math.floor(remaining / 60)).padStart(2, "0")}:${String(remaining % 60).padStart(2, "0")}`,
    progress,
    remaining,
    expired: remaining === 0,
  };
}

export function GameView({
  projection,
  locale,
  t,
  messages,
  isHost,
  busy,
  onCommand,
  onChat,
  onPause,
  onResume,
  onFinish,
  onNewGame,
}: GameViewProps) {
  const [roleRevealed, setRoleRevealed] = useState(false);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [pendingCommand, setPendingCommand] = useState<string | null>(null);
  const [optimisticVoteId, setOptimisticVoteId] = useState<string | null>(null);
  const countdown = useCountdown(projection.phaseEndsAt, projection.phaseDurationSeconds);
  const playerNames = useMemo(
    () => new Map(projection.players.map((player) => [player.playerId, player.displayName])),
    [projection.players],
  );
  const selectedVoteId = optimisticVoteId ?? projection.votes[projection.self.playerId] ?? null;
  const allowedVoteIds = new Set(
    projection.allowedCommands.flatMap((command) =>
      command.type === "CAST_VOTE" ? [command.targetId] : [],
    ),
  );
  const voteTotals = new Map<string, number>();
  for (const targetId of Object.values(projection.votes)) {
    voteTotals.set(targetId, (voteTotals.get(targetId) ?? 0) + 1);
  }
  const latestOutcome = [...projection.publicEvents]
    .reverse()
    .find((event) => event.kind === "night-result" || event.kind === "vote-result");
  const showVoteRecord =
    projection.phase === "voting" ||
    (latestOutcome?.kind === "vote-result" && Object.keys(projection.votes).length > 0);
  const interactive = projection.controlStatus === "running" && projection.status === "active";

  useEffect(() => {
    setPendingCommand(null);
    setOptimisticVoteId(null);
  }, [projection.revision, projection.phase]);

  const eventDescription = (event: PlayerProjectionDto["publicEvents"][number]): string => {
    if (event.kind === "night-result") {
      const names = (event.playerIds ?? []).map(
        (playerId) => playerNames.get(playerId) ?? t("target"),
      );
      return names.length === 0 ? t("nightNoDeaths") : `${t("nightDeaths")} ${names.join(", ")}.`;
    }
    if (event.kind === "vote-result") {
      if (event.outcome === "protected") return t("voteProtected");
      if (event.outcome === "tie") return t("voteTie");
      if (event.outcome === "no-votes") return t("voteNoVotes");
      const name =
        event.playerIds?.[0] === undefined ? t("target") : playerNames.get(event.playerIds[0]);
      return `${name ?? t("target")} — ${t("eliminated")}.`;
    }
    if (event.kind === "game-ended") return t("gameEnded");
    return `${t("phaseChanged")}: ${t(phaseKey(event.phase ?? projection.phase))}.`;
  };

  const submitCommand = (command: GameCommand): void => {
    const key = JSON.stringify(command);
    setPendingCommand(key);
    if (command.type === "CAST_VOTE") setOptimisticVoteId(command.targetId);
    void onCommand(command)
      .then((accepted) => {
        if (!accepted && command.type === "CAST_VOTE") {
          setOptimisticVoteId((current) => (current === command.targetId ? null : current));
        }
      })
      .finally(() => {
        window.setTimeout(
          () => setPendingCommand((current) => (current === key ? null : current)),
          1_500,
        );
      });
  };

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

  const gameControls = (status: "running" | "paused" | "completed" | "aborted") => {
    const finished = status === "completed" || status === "aborted";
    if (status === "running" && !isHost) return null;
    return (
      <section className={`game-control panel control-${status}`} aria-live="polite">
        {status !== "completed" ? (
          <div>
            <p className="eyebrow">{finished ? t("finalVerdict") : t("gameControls")}</p>
            {status === "paused" ? <h2>{t("pausedTitle")}</h2> : null}
            {status === "paused" ? <p>{t("pausedBody")}</p> : null}
            {status === "aborted" ? <h2>{t("endedEarlyTitle")}</h2> : null}
            {status === "aborted" ? <p>{t("endedEarlyBody")}</p> : null}
            {finished && !isHost ? <p>{t("waitingForHost")}</p> : null}
          </div>
        ) : !isHost ? (
          <p>{t("waitingForHost")}</p>
        ) : null}
        {finished && isHost ? <p>{t("freshGameHint")}</p> : null}
        {isHost ? (
          <div className="control-actions">
            {status === "running" ? (
              <button type="button" disabled={busy} onClick={() => void onPause()}>
                {t("pauseGame")}
              </button>
            ) : null}
            {status === "paused" ? (
              <button
                className="primary"
                type="button"
                disabled={busy}
                onClick={() => void onResume()}
              >
                {t("resumeGame")}
              </button>
            ) : null}
            {status === "running" || status === "paused" ? (
              confirmFinish ? (
                <>
                  <button
                    className="danger"
                    type="button"
                    disabled={busy}
                    onClick={() => void onFinish()}
                  >
                    {t("confirmEndGame")}
                  </button>
                  <button type="button" disabled={busy} onClick={() => setConfirmFinish(false)}>
                    {t("cancel")}
                  </button>
                </>
              ) : (
                <button type="button" disabled={busy} onClick={() => setConfirmFinish(true)}>
                  {t("endGame")}
                </button>
              )
            ) : null}
            {finished ? (
              <button
                className="primary"
                type="button"
                disabled={busy}
                onClick={() => void onNewGame()}
              >
                {t("newGame")}
              </button>
            ) : null}
          </div>
        ) : null}
      </section>
    );
  };

  if (projection.controlStatus === "aborted") {
    return (
      <main className="lifecycle shell">
        <section className="verdict aborted panel">
          <div className="verdict-mark" aria-hidden="true">
            ×
          </div>
          {gameControls("aborted")}
        </section>
        <footer>{locale.toUpperCase()} · FALSE QUORUM</footer>
      </main>
    );
  }

  if (projection.phase === "role-reveal" && !roleRevealed) {
    if (projection.controlStatus === "paused") {
      return (
        <main className="sealed shell paused-seal">
          <div className="seal" aria-hidden="true">
            <span>Ⅱ</span>
          </div>
          {gameControls("paused")}
        </main>
      );
    }
    return (
      <main className="sealed shell">
        <p className="eyebrow">{t("confidential")}</p>
        <h1>{t("sealedDossier")}</h1>
        <div className="seal" aria-hidden="true">
          <span>FQ</span>
        </div>
        <p>{t("roleRevealIntro")}</p>
        <button className="primary" type="button" onClick={() => setRoleRevealed(true)}>
          {t("revealRole")}
        </button>
        {gameControls("running")}
      </main>
    );
  }

  const role = projection.privateRole;
  const nightCommands = projection.allowedCommands.filter(
    (command): command is Extract<GameCommand, { type: "USE_ABILITY" }> =>
      command.type === "USE_ABILITY",
  );
  const abilityIds = [...new Set(nightCommands.map((command) => command.abilityId))];
  const skipCommand = projection.allowedCommands.find((command) => command.type === "SKIP_ACTION");
  const acknowledgeCommand = projection.allowedCommands.find(
    (command) => command.type === "ACKNOWLEDGE_ROLE",
  );

  return (
    <main className={`game shell phase-${projection.phase} control-${projection.controlStatus}`}>
      <header className="phase-header">
        <div>
          <p className="eyebrow">{t("phase")}</p>
          <h1>{t(phaseKey(projection.phase))}</h1>
          <p className="phase-summary">{t(phaseIntroKey(projection.phase))}</p>
        </div>
        <div
          className={`timer-card ${
            projection.controlStatus === "paused"
              ? "paused"
              : countdown.remaining !== null && countdown.remaining <= 10
                ? "urgent"
                : ""
          }`}
          aria-live="polite"
        >
          <span>
            {projection.controlStatus === "paused" ? t("pausedTitle") : t("timeRemaining")}
          </span>
          <time>
            {projection.controlStatus === "paused"
              ? "Ⅱ"
              : countdown.expired
                ? "00:00"
                : (countdown.label ?? "—")}
          </time>
          <div className="timer-track" aria-hidden="true">
            <span style={{ transform: `scaleX(${countdown.progress})` }} />
          </div>
          <small>
            {projection.controlStatus === "paused"
              ? t("pausedBody")
              : countdown.expired
                ? t("confirmingPhase")
                : countdown.label === null
                  ? t("waitingDeadline")
                  : ""}
          </small>
        </div>
      </header>

      {projection.controlStatus === "paused"
        ? gameControls("paused")
        : projection.controlStatus === "running"
          ? gameControls("running")
          : null}

      <section
        className="phase-stage"
        aria-live="assertive"
        key={`${projection.phase}:${projection.round}`}
      >
        <div className="stage-number">{String(projection.round).padStart(2, "0")}</div>
        <div>
          <p className="eyebrow">
            {t("round")} {projection.round}
          </p>
          <h2>{t(phaseKey(projection.phase))}</h2>
          {latestOutcome === undefined ? null : <p>{eventDescription(latestOutcome)}</p>}
        </div>
      </section>

      {role === null ? null : (
        <section className={`dossier panel role-${role.roleId}`}>
          <div className="role-mark" aria-hidden="true">
            {roleMark(role.roleId)}
          </div>
          <div>
            <p className="eyebrow">{t("dossier")}</p>
            <h2>{t(role.roleId)}</h2>
            <p className="faction">
              {role.factionId === "maniac" ? t("maniacFaction") : t(role.factionId)}
            </p>
          </div>
          {role.allyIds.length === 0 ? null : (
            <div className="private-list">
              <strong>{t("allies")}</strong>
              <p>{role.allyIds.map((playerId) => playerNames.get(playerId)).join(", ")}</p>
            </div>
          )}
          <div className="private-list">
            {projection.privateResults.length === 0 ? (
              <small>{t("noPrivateResults")}</small>
            ) : (
              <ul>
                {projection.privateResults.map((record) => (
                  <li key={`${record.round}:${record.abilityId}:${record.targetId}`}>
                    {playerNames.get(record.targetId)} — {resultLabel(record.result, t)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      <section className="table panel" aria-label={t("table")}>
        {projection.players.map((player) => {
          const selected = selectedVoteId === player.playerId;
          const canVote = projection.phase === "voting" && allowedVoteIds.has(player.playerId);
          return (
            <article
              className={[
                "player",
                player.alive ? "" : "dead",
                player.connected ? "connected" : "offline",
                player.playerId === projection.self.playerId ? "self" : "",
                selected ? "vote-selected" : "",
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
              {projection.phase === "voting" && player.alive ? (
                <div className="vote-control">
                  <span>
                    {t("votesCast")}: {voteTotals.get(player.playerId) ?? 0}
                  </span>
                  {canVote ? (
                    <button
                      className={selected ? "selected" : ""}
                      type="button"
                      disabled={pendingCommand !== null}
                      aria-pressed={selected}
                      onClick={() =>
                        submitCommand({ type: "CAST_VOTE", targetId: player.playerId })
                      }
                    >
                      {selected ? t("changeVote") : t("vote")}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </article>
          );
        })}
      </section>

      {showVoteRecord ? (
        <section className="vote-record panel" aria-live="polite">
          <div>
            <p className="eyebrow">{t("yourVote")}</p>
            <strong>
              {selectedVoteId === null ? t("noVote") : playerNames.get(selectedVoteId)}
            </strong>
          </div>
          <ol>
            {projection.players
              .filter(
                (player) =>
                  projection.votes[player.playerId] !== undefined ||
                  (projection.phase === "voting" && player.alive),
              )
              .map((player) => (
                <li key={player.playerId}>
                  <span>{player.displayName}</span>
                  <span>→</span>
                  <strong>
                    {playerNames.get(projection.votes[player.playerId] ?? "") ?? t("noVote")}
                  </strong>
                </li>
              ))}
          </ol>
        </section>
      ) : null}

      {projection.result === null ? null : (
        <section className="result verdict panel">
          <div className="verdict-mark" aria-hidden="true">
            FQ
          </div>
          <p className="eyebrow">{t("finalVerdict")}</p>
          <h2>{factionName(projection.result.winner, t)}</h2>
          <p className="verdict-copy">{t("endedIntro")}</p>
          <ol className="role-verdicts">
            {projection.result.roles.map((entry) => (
              <li key={entry.playerId}>
                <span>{playerNames.get(entry.playerId)}</span>
                <strong>{t(entry.roleId)}</strong>
              </li>
            ))}
          </ol>
          {gameControls("completed")}
        </section>
      )}

      {projection.phase === "discussion" && interactive ? (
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

      <section className="event-log panel">
        <p className="eyebrow">{t("eventLog")}</p>
        <ol>
          {[...projection.publicEvents].reverse().map((event) => (
            <li key={`${event.revision}:${event.kind}`}>
              <span>{String(event.round).padStart(2, "0")}</span>
              <p>{eventDescription(event)}</p>
            </li>
          ))}
        </ol>
      </section>

      {interactive && projection.phase === "night" && projection.nightActionStatus !== "pending" ? (
        <div className="action-status" role="status">
          {t(
            projection.nightActionStatus === "submitted"
              ? "actionSubmitted"
              : projection.nightActionStatus === "skipped"
                ? "actionSkipped"
                : "actionNotRequired",
          )}
        </div>
      ) : null}

      {!interactive ||
      (acknowledgeCommand === undefined &&
        abilityIds.length === 0 &&
        skipCommand === undefined) ? null : (
        <section className="action-sheet">
          <p className="eyebrow">{t("actions")}</p>
          {acknowledgeCommand === undefined ? null : (
            <button
              className="primary"
              type="button"
              disabled={pendingCommand !== null}
              onClick={() => submitCommand(acknowledgeCommand)}
            >
              {t("confirmRole")}
            </button>
          )}
          {abilityIds.map((abilityId) => (
            <div className="ability-group" key={abilityId}>
              <h3>{t(abilityId)}</h3>
              <div className="target-grid">
                {nightCommands
                  .filter((command) => command.abilityId === abilityId)
                  .map((command) => (
                    <button
                      key={command.targetId}
                      type="button"
                      disabled={pendingCommand !== null}
                      onClick={() => submitCommand(command)}
                    >
                      {playerNames.get(command.targetId) ?? t("target")}
                    </button>
                  ))}
              </div>
            </div>
          ))}
          {skipCommand === undefined ? null : (
            <button
              type="button"
              disabled={pendingCommand !== null}
              onClick={() => submitCommand(skipCommand)}
            >
              {t("skip")}
            </button>
          )}
        </section>
      )}
      <footer>{locale.toUpperCase()} · FALSE QUORUM</footer>
    </main>
  );
}
