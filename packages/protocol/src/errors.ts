export const ERROR_CODES = [
  "INVALID_REQUEST",
  "UNAUTHORIZED",
  "ORIGIN_NOT_ALLOWED",
  "RATE_LIMITED",
  "ROOM_NOT_FOUND",
  "ROOM_UNAVAILABLE",
  "ROOM_FULL",
  "HOST_REQUIRED",
  "PLAYERS_NOT_READY",
  "GAME_NOT_FOUND",
  "GAME_NOT_RUNNING",
  "GAME_NOT_PAUSED",
  "GAME_NOT_FINISHED",
  "REVISION_CONFLICT",
  "COMMAND_REJECTED",
  "INTERNAL_ERROR",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export type CommandAck =
  | {
      readonly accepted: true;
      readonly commandId: string;
      readonly revision: number;
    }
  | {
      readonly accepted: false;
      readonly commandId: string | null;
      readonly code: ErrorCode;
      readonly revision: number | null;
    };
