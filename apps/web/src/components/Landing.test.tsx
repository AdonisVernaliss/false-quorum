// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";

import { translate } from "../i18n.js";
import { Landing } from "./Landing.js";

describe("Landing", () => {
  afterEach(cleanup);

  test("normalizes a pasted room code before joining", () => {
    let submittedCode: string | null = null;
    render(
      <Landing
        t={(key) => translate("en", key)}
        busy={false}
        onCreate={() => Promise.resolve()}
        onJoin={(input) => {
          submittedCode = input.roomCode;
          return Promise.resolve();
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Join by code" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Display name" }), {
      target: { value: "Guest" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Room code" }), {
      target: { value: " qrm742 " },
    });
    expect(screen.getByRole("textbox", { name: "Room code" })).toHaveValue("QRM742");
    const submit = screen.getByRole("button", { name: "Join by code" });
    const form = submit.closest("form");
    if (form === null) throw new Error("Missing join form");
    fireEvent.submit(form);

    expect(submittedCode).toBe("QRM742");
  });

  test("submits an Extended room only with a supported table size", () => {
    let submitted: { mode: string; seatCount: number } | null = null;
    render(
      <Landing
        t={(key) => translate("en", key)}
        busy={false}
        onCreate={(input) => {
          submitted = input;
          return Promise.resolve();
        }}
        onJoin={() => Promise.resolve()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Create private room" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Display name" }), {
      target: { value: "Host" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Extended/ }));
    const form = screen.getByRole("button", { name: "Create private room" }).closest("form");
    if (form === null) throw new Error("Missing create form");
    fireEvent.submit(form);

    expect(submitted).toMatchObject({ mode: "extended", seatCount: 8 });
  });
});
