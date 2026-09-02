// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { translate } from "../i18n.js";
import { Lobby } from "./Lobby.js";

afterEach(cleanup);

test("requires confirmation before releasing the other lobby seats", () => {
  let resets = 0;
  render(
    <Lobby
      room={{
        roomId: "room",
        code: "QRM742",
        hostPlayerId: "host",
        mode: "classic",
        seatCount: 6,
        status: "lobby",
        gameId: null,
        members: [
          { playerId: "host", displayName: "Host", seat: 0, ready: false, controller: "human" },
          { playerId: "guest", displayName: "Guest", seat: 1, ready: false, controller: "human" },
        ],
      }}
      playerId="host"
      busy={false}
      t={(key) => translate("en", key)}
      onReady={async () => {}}
      onFill={async () => {}}
      onStart={async () => {}}
      onReset={() => {
        resets += 1;
        return Promise.resolve();
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Clear table" }));
  expect(resets).toBe(0);
  expect(screen.getByText(/Other players will need to join again/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Release seats" }));
  expect(resets).toBe(1);
});
