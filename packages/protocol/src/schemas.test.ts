import { describe, expect, test } from "vitest";

import {
  chatMessageSchema,
  errorResponseSchema,
  gameCommandEnvelopeSchema,
  roomCreateSchema,
  roomJoinSchema,
} from "./schemas.js";

const commandId = "018f6f4e-7b1b-7a6d-8f9e-44e55f20c221";
const gameId = "018f6f4e-7b1b-7a6d-8f9e-44e55f20c222";
const playerId = "018f6f4e-7b1b-7a6d-8f9e-44e55f20c223";

describe("protocol schemas", () => {
  test("accepts valid room and game command payloads", () => {
    expect(
      roomCreateSchema.parse({
        protocolVersion: 2,
        displayName: "Mara",
        mode: "extended",
        seatCount: 10,
        password: "quiet-room",
      }),
    ).toEqual({
      protocolVersion: 2,
      displayName: "Mara",
      mode: "extended",
      seatCount: 10,
      password: "quiet-room",
    });
    expect(
      roomJoinSchema.parse({ protocolVersion: 2, roomCode: "QRM742", displayName: "Otto" }),
    ).toEqual({ protocolVersion: 2, roomCode: "QRM742", displayName: "Otto" });
    expect(
      gameCommandEnvelopeSchema.parse({
        protocolVersion: 2,
        commandId,
        gameId,
        expectedRevision: 7,
        command: { type: "USE_ABILITY", abilityId: "protect", targetId: playerId },
      }),
    ).toMatchObject({ command: { type: "USE_ABILITY", abilityId: "protect" } });
  });

  test("rejects unknown fields and unsupported protocol versions", () => {
    expect(
      roomCreateSchema.safeParse({
        protocolVersion: 2,
        displayName: "Mara",
        mode: "classic",
        seatCount: 6,
        admin: true,
      }).success,
    ).toBe(false);
    expect(roomCreateSchema.safeParse({ protocolVersion: 1, displayName: "Mara" }).success).toBe(
      false,
    );
  });

  test("accepts only stable public error codes", () => {
    expect(errorResponseSchema.parse({ code: "ORIGIN_NOT_ALLOWED" })).toEqual({
      code: "ORIGIN_NOT_ALLOWED",
    });
    expect(errorResponseSchema.safeParse({ code: "DATABASE_DETAILS" }).success).toBe(false);
    expect(
      errorResponseSchema.safeParse({ code: "INTERNAL_ERROR", detail: "private" }).success,
    ).toBe(false);
  });

  test("rejects oversized names and chat", () => {
    expect(
      roomCreateSchema.safeParse({
        protocolVersion: 2,
        displayName: "x".repeat(33),
        mode: "classic",
        seatCount: 6,
      }).success,
    ).toBe(false);
    expect(
      chatMessageSchema.safeParse({
        protocolVersion: 2,
        commandId,
        gameId,
        message: "x".repeat(501),
      }).success,
    ).toBe(false);
  });

  test("rejects invalid UUIDs, revisions, room codes, and malformed commands", () => {
    expect(
      gameCommandEnvelopeSchema.safeParse({
        protocolVersion: 2,
        commandId: "not-a-uuid",
        gameId,
        expectedRevision: 0,
        command: { type: "ACKNOWLEDGE_ROLE" },
      }).success,
    ).toBe(false);
    expect(
      gameCommandEnvelopeSchema.safeParse({
        protocolVersion: 2,
        commandId,
        gameId,
        expectedRevision: -1,
        command: { type: "ACKNOWLEDGE_ROLE" },
      }).success,
    ).toBe(false);
    expect(
      gameCommandEnvelopeSchema.safeParse({
        protocolVersion: 2,
        commandId,
        gameId,
        expectedRevision: 0,
        command: { type: "USE_ABILITY", abilityId: "heal", targetId: playerId },
      }).success,
    ).toBe(false);
    expect(
      roomJoinSchema.safeParse({ protocolVersion: 2, roomCode: "bad", displayName: "Otto" })
        .success,
    ).toBe(false);
  });

  test("enforces supported room sizes for each mode", () => {
    expect(
      roomCreateSchema.safeParse({
        protocolVersion: 2,
        displayName: "Mara",
        mode: "classic",
        seatCount: 12,
      }).success,
    ).toBe(true);
    expect(
      roomCreateSchema.safeParse({
        protocolVersion: 2,
        displayName: "Mara",
        mode: "extended",
        seatCount: 7,
      }).success,
    ).toBe(false);
  });
});
