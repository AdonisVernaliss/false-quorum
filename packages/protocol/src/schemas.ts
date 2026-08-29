import { z } from "zod";

import { ERROR_CODES } from "./errors.js";

export const PROTOCOL_VERSION = 1 as const;

const protocolVersionSchema = z.literal(PROTOCOL_VERSION);
const identifierSchema = z.uuid();
const displayNameSchema = z.string().trim().min(1).max(32);
const passwordSchema = z.string().min(8).max(128);
const roomCodeSchema = z.string().regex(/^[A-Z2-9]{6}$/);

export const errorResponseSchema = z.object({ code: z.enum(ERROR_CODES) }).strict();

export const roomCreateSchema = z
  .object({
    protocolVersion: protocolVersionSchema,
    displayName: displayNameSchema,
    password: passwordSchema.optional(),
  })
  .strict();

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
    seat: z.number().int().min(0).max(5),
    ready: z.boolean(),
    controller: z.enum(["human", "bot"]),
  })
  .strict();

export const roomSchema = z
  .object({
    roomId: identifierSchema,
    code: roomCodeSchema,
    hostPlayerId: identifierSchema,
    status: z.enum(["lobby", "active"]),
    gameId: identifierSchema.nullable(),
    members: z.array(roomMemberSchema).max(6),
  })
  .strict();

export const roomResponseSchema = z
  .object({ protocolVersion: protocolVersionSchema, room: roomSchema })
  .strict();

export const sessionResponseSchema = z
  .object({
    protocolVersion: protocolVersionSchema,
    playerId: identifierSchema,
    room: roomSchema,
  })
  .strict();

export const acknowledgeRoleCommandSchema = z
  .object({ type: z.literal("ACKNOWLEDGE_ROLE") })
  .strict();
export const useAbilityCommandSchema = z
  .object({
    type: z.literal("USE_ABILITY"),
    abilityId: z.enum(["kill", "protect", "investigate"]),
    targetId: identifierSchema,
  })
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
    seat: z.number().int().min(0).max(5),
    displayName: displayNameSchema,
    alive: z.boolean(),
    connected: z.boolean(),
    controller: z.enum(["human", "bot"]),
  })
  .strict();

const privateRoleSchema = z
  .object({
    roleId: z.enum(["civilian", "mafia", "doctor", "commissioner"]),
    factionId: z.enum(["town", "mafia"]),
    abilityId: z.enum(["kill", "protect", "investigate"]).nullable(),
  })
  .strict();

const investigationSchema = z
  .object({
    round: z.number().int().positive(),
    targetId: identifierSchema,
    result: z.enum(["MAFIA", "NOT_MAFIA"]),
  })
  .strict();

export const playerProjectionSchema = z
  .object({
    protocolVersion: protocolVersionSchema,
    gameId: identifierSchema,
    revision: z.number().int().nonnegative(),
    status: z.enum(["active", "ended"]),
    phase: z.enum(["role-reveal", "night", "discussion", "voting", "ended"]),
    round: z.number().int().positive(),
    phaseEndsAt: z.string().datetime().nullable(),
    self: publicPlayerSchema,
    players: z.array(publicPlayerSchema).length(6),
    privateRole: privateRoleSchema.nullable(),
    investigations: z.array(investigationSchema),
    allowedCommands: z.array(gameCommandSchema),
    result: z
      .object({
        winner: z.enum(["town", "mafia"]),
        roles: z.array(
          z
            .object({
              playerId: identifierSchema,
              roleId: z.enum(["civilian", "mafia", "doctor", "commissioner"]),
            })
            .strict(),
        ),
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
