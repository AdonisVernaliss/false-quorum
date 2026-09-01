import { z } from "zod";

import { ERROR_CODES } from "./errors.js";

export const PROTOCOL_VERSION = 2 as const;

const protocolVersionSchema = z.literal(PROTOCOL_VERSION);
const identifierSchema = z.uuid();
const displayNameSchema = z.string().trim().min(1).max(32);
const passwordSchema = z.string().min(8).max(128);
const roomCodeSchema = z.string().regex(/^[A-Z2-9]{6}$/);
const modeSchema = z.enum(["classic", "extended"]);
const roleSchema = z.enum([
  "civilian",
  "mafia",
  "doctor",
  "commissioner",
  "don",
  "escort",
  "maniac",
  "bodyguard",
  "lawyer",
]);
const factionSchema = z.enum(["town", "mafia", "maniac"]);
const winnerSchema = z.enum(["town", "mafia", "maniac", "draw"]);
const abilitySchema = z.enum([
  "kill",
  "protect",
  "investigate",
  "commissioner-shot",
  "roleblock",
  "serial-kill",
  "find-commissioner",
  "guard",
  "defend",
]);
const phaseSchema = z.enum(["role-reveal", "night", "discussion", "voting", "ended"]);

export const errorResponseSchema = z.object({ code: z.enum(ERROR_CODES) }).strict();

export const roomCreateSchema = z
  .object({
    protocolVersion: protocolVersionSchema,
    displayName: displayNameSchema,
    mode: modeSchema,
    seatCount: z.number().int().min(6).max(12),
    password: passwordSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.mode === "extended" && value.seatCount < 8) {
      context.addIssue({
        code: "custom",
        path: ["seatCount"],
        message: "Extended requires 8 seats",
      });
    }
  });

export const roomJoinSchema = z
  .object({
    protocolVersion: protocolVersionSchema,
    roomCode: roomCodeSchema,
    displayName: displayNameSchema,
    password: passwordSchema.optional(),
  })
  .strict();

export const roomReadySchema = z
  .object({ protocolVersion: protocolVersionSchema, ready: z.boolean() })
  .strict();
export const roomStartSchema = z.object({ protocolVersion: protocolVersionSchema }).strict();

export const roomMemberSchema = z
  .object({
    playerId: identifierSchema,
    displayName: displayNameSchema,
    seat: z.number().int().min(0).max(11),
    ready: z.boolean(),
    controller: z.enum(["human", "bot"]),
  })
  .strict();

export const roomSchema = z
  .object({
    roomId: identifierSchema,
    code: roomCodeSchema,
    hostPlayerId: identifierSchema,
    mode: modeSchema,
    seatCount: z.number().int().min(6).max(12),
    status: z.enum(["lobby", "active"]),
    gameId: identifierSchema.nullable(),
    members: z.array(roomMemberSchema).max(12),
  })
  .superRefine((value, context) => {
    if (value.mode === "extended" && value.seatCount < 8) {
      context.addIssue({
        code: "custom",
        path: ["seatCount"],
        message: "Extended requires 8 seats",
      });
    }
    if (value.members.length > value.seatCount) {
      context.addIssue({ code: "custom", path: ["members"], message: "Too many members" });
    }
  });

export const roomResponseSchema = z
  .object({ protocolVersion: protocolVersionSchema, room: roomSchema })
  .strict();
export const sessionResponseSchema = z
  .object({ protocolVersion: protocolVersionSchema, playerId: identifierSchema, room: roomSchema })
  .strict();

export const acknowledgeRoleCommandSchema = z
  .object({ type: z.literal("ACKNOWLEDGE_ROLE") })
  .strict();
export const useAbilityCommandSchema = z
  .object({ type: z.literal("USE_ABILITY"), abilityId: abilitySchema, targetId: identifierSchema })
  .strict();
export const skipActionCommandSchema = z.object({ type: z.literal("SKIP_ACTION") }).strict();
export const castVoteCommandSchema = z
  .object({ type: z.literal("CAST_VOTE"), targetId: identifierSchema })
  .strict();

export const gameCommandSchema = z.discriminatedUnion("type", [
  acknowledgeRoleCommandSchema,
  useAbilityCommandSchema,
  skipActionCommandSchema,
  castVoteCommandSchema,
]);

export const gameCommandEnvelopeSchema = z
  .object({
    protocolVersion: protocolVersionSchema,
    commandId: identifierSchema,
    gameId: identifierSchema,
    expectedRevision: z.number().int().nonnegative(),
    command: gameCommandSchema,
  })
  .strict();

export const chatMessageSchema = z
  .object({
    protocolVersion: protocolVersionSchema,
    commandId: identifierSchema,
    gameId: identifierSchema,
    message: z.string().trim().min(1).max(500),
  })
  .strict();

export const publicPlayerSchema = z
  .object({
    playerId: identifierSchema,
    seat: z.number().int().min(0).max(11),
    displayName: displayNameSchema,
    alive: z.boolean(),
    connected: z.boolean(),
    controller: z.enum(["human", "bot"]),
  })
  .strict();

const privateRoleSchema = z
  .object({
    roleId: roleSchema,
    factionId: factionSchema,
    abilityIds: z.array(abilitySchema),
    allyIds: z.array(identifierSchema),
  })
  .strict();

const privateResultSchema = z
  .object({
    round: z.number().int().positive(),
    abilityId: z.enum(["investigate", "find-commissioner"]),
    targetId: identifierSchema,
    result: z.enum(["THREAT", "NOT_THREAT", "COMMISSIONER", "NOT_COMMISSIONER"]),
  })
  .strict();

const publicEventSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    round: z.number().int().positive(),
    kind: z.enum(["phase-start", "night-result", "vote-result", "game-ended"]),
    phase: phaseSchema.optional(),
    playerIds: z.array(identifierSchema).optional(),
    outcome: z.enum(["eliminated", "protected", "tie", "no-votes"]).optional(),
    winner: winnerSchema.optional(),
  })
  .strict();

export const playerProjectionSchema = z
  .object({
    protocolVersion: protocolVersionSchema,
    gameId: identifierSchema,
    controlStatus: z.enum(["running", "paused", "completed", "aborted"]),
    revision: z.number().int().nonnegative(),
    mode: modeSchema,
    status: z.enum(["active", "ended"]),
    phase: phaseSchema,
    round: z.number().int().positive(),
    phaseEndsAt: z.string().datetime().nullable(),
    phaseDurationSeconds: z.number().positive().nullable(),
    self: publicPlayerSchema,
    players: z.array(publicPlayerSchema).min(6).max(12),
    privateRole: privateRoleSchema.nullable(),
    privateResults: z.array(privateResultSchema),
    nightActionStatus: z.enum(["pending", "submitted", "skipped", "not-required"]).nullable(),
    votes: z.record(identifierSchema, identifierSchema),
    publicEvents: z.array(publicEventSchema),
    allowedCommands: z.array(gameCommandSchema),
    result: z
      .object({
        winner: winnerSchema,
        roles: z.array(z.object({ playerId: identifierSchema, roleId: roleSchema }).strict()),
      })
      .strict()
      .nullable(),
  })
  .strict();

export type RoomCreateInput = z.infer<typeof roomCreateSchema>;
export type RoomJoinInput = z.infer<typeof roomJoinSchema>;
export type RoomReadyInput = z.infer<typeof roomReadySchema>;
export type RoomDto = z.infer<typeof roomSchema>;
export type RoomMemberDto = z.infer<typeof roomMemberSchema>;
export type RoomResponse = z.infer<typeof roomResponseSchema>;
export type SessionResponse = z.infer<typeof sessionResponseSchema>;
export type GameCommand = z.infer<typeof gameCommandSchema>;
export type GameCommandEnvelope = z.infer<typeof gameCommandEnvelopeSchema>;
export type ChatMessageInput = z.infer<typeof chatMessageSchema>;
export type PlayerProjectionDto = z.infer<typeof playerProjectionSchema>;
