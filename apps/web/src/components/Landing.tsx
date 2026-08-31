import { useState, type FormEvent } from "react";

import type { TranslationKey } from "../i18n.js";

interface LandingProps {
  readonly t: (key: TranslationKey) => string;
  readonly busy: boolean;
  readonly onCreate: (input: {
    displayName: string;
    mode: "classic" | "extended";
    seatCount: number;
    password?: string;
  }) => Promise<void>;
  readonly onJoin: (input: {
    displayName: string;
    roomCode: string;
    password?: string;
  }) => Promise<void>;
}

export function Landing({ t, busy, onCreate, onJoin }: LandingProps) {
  const [mode, setMode] = useState<"landing" | "create" | "join">("landing");
  const [displayName, setDisplayName] = useState("");
  const [roomCode, setRoomCode] = useState("");
  const [password, setPassword] = useState("");
  const [gameMode, setGameMode] = useState<"classic" | "extended">("classic");
  const [seatCount, setSeatCount] = useState(6);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const optionalPassword = password.length === 0 ? {} : { password };
    if (mode === "create") {
      void onCreate({
        displayName: displayName.trim(),
        mode: gameMode,
        seatCount,
        ...optionalPassword,
      });
    } else if (mode === "join") {
      void onJoin({
        displayName: displayName.trim(),
        roomCode: roomCode.trim().toUpperCase(),
        ...optionalPassword,
      });
    }
  };

  return (
    <main className="landing">
      <div className="landing-atmosphere" aria-hidden="true">
        <span className="moon" />
        <span className="blind-lines" />
      </div>
      <div className="landing-mark" aria-hidden="true">
        <span>FQ</span>
      </div>
      <p className="eyebrow">FALSE QUORUM</p>
      <h1>{t("headline")}</h1>
      <p className="lede">{t("tagline")}</p>
      <p className="landing-brief">{t("lobbyBrief")}</p>

      {mode === "landing" ? (
        <div className="landing-actions">
          <button className="primary" type="button" onClick={() => setMode("create")}>
            {t("createRoom")}
          </button>
          <button type="button" onClick={() => setMode("join")}>
            {t("joinRoom")}
          </button>
        </div>
      ) : (
        <form className="entry-form" onSubmit={submit}>
          <label>
            {t("displayName")}
            <input
              required
              maxLength={32}
              autoComplete="nickname"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
            />
          </label>
          {mode === "create" ? (
            <>
              <fieldset className="mode-picker">
                <legend>{t("mode")}</legend>
                {(["classic", "extended"] as const).map((option) => (
                  <button
                    key={option}
                    className={gameMode === option ? "selected" : ""}
                    type="button"
                    aria-pressed={gameMode === option}
                    onClick={() => {
                      setGameMode(option);
                      if (option === "extended" && seatCount < 8) setSeatCount(8);
                    }}
                  >
                    <strong>{t(option === "classic" ? "classicMode" : "extendedMode")}</strong>
                    <small>
                      {t(option === "classic" ? "classicDescription" : "extendedDescription")}
                    </small>
                  </button>
                ))}
              </fieldset>
              <label>
                {t("seatCount")}
                <select
                  value={seatCount}
                  onChange={(event) => setSeatCount(Number(event.target.value))}
                >
                  {Array.from(
                    { length: 13 - (gameMode === "classic" ? 6 : 8) },
                    (_, index) => index + (gameMode === "classic" ? 6 : 8),
                  ).map((count) => (
                    <option key={count} value={count}>
                      {count} {t("players")}
                    </option>
                  ))}
                </select>
              </label>
              <p className="role-preview">
                {t("roleSet")}: {t(gameMode === "classic" ? "classicRoles" : "extendedRoles")}
              </p>
            </>
          ) : null}
          {mode === "join" ? (
            <label>
              {t("roomCode")}
              <input
                required
                minLength={6}
                maxLength={6}
                autoCapitalize="characters"
                autoComplete="one-time-code"
                spellCheck={false}
                value={roomCode}
                onChange={(event) =>
                  setRoomCode(event.target.value.replace(/\s+/g, "").toUpperCase())
                }
              />
            </label>
          ) : null}
          <label>
            {t("password")}
            <input
              type="password"
              minLength={8}
              maxLength={128}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <button className="primary" disabled={busy} type="submit">
            {mode === "create" ? t("createRoom") : t("joinRoom")}
          </button>
          <button type="button" onClick={() => setMode("landing")}>
            {t("back")}
          </button>
        </form>
      )}
    </main>
  );
}
