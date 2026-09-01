import {
  errorResponseSchema,
  PROTOCOL_VERSION,
  roomResponseSchema,
  sessionResponseSchema,
  type ErrorCode,
  type RoomDto,
  type SessionResponse,
} from "@false-quorum/protocol";

export class ApiRequestError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly status: number,
  ) {
    super(code);
    this.name = "ApiRequestError";
  }
}

async function request(path: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(path, {
    ...init,
    credentials: "include",
    headers: { "content-type": "application/json", ...init?.headers },
  });
  const body = (await response.json()) as unknown;
  if (!response.ok) {
    const error = errorResponseSchema.safeParse(body);
    throw new ApiRequestError(error.success ? error.data.code : "INTERNAL_ERROR", response.status);
  }
  return body;
}

export async function restoreSession(): Promise<SessionResponse | null> {
  try {
    return sessionResponseSchema.parse(await request("/api/session"));
  } catch {
    return null;
  }
}

export async function createRoom(input: {
  readonly displayName: string;
  readonly mode: "classic" | "extended";
  readonly seatCount: number;
  readonly password?: string;
}): Promise<RoomDto> {
  const body = await request("/api/rooms", {
    method: "POST",
    body: JSON.stringify({ protocolVersion: PROTOCOL_VERSION, ...input }),
  });
  return roomResponseSchema.parse(body).room;
}

export async function joinRoom(input: {
  readonly displayName: string;
  readonly roomCode: string;
  readonly password?: string;
}): Promise<RoomDto> {
  const body = await request("/api/rooms/join", {
    method: "POST",
    body: JSON.stringify({ protocolVersion: PROTOCOL_VERSION, ...input }),
  });
  return roomResponseSchema.parse(body).room;
}

export async function setReady(roomCode: string, ready: boolean): Promise<RoomDto> {
  const body = await request(`/api/rooms/${roomCode}/ready`, {
    method: "POST",
    body: JSON.stringify({ protocolVersion: PROTOCOL_VERSION, ready }),
  });
  return roomResponseSchema.parse(body).room;
}

export async function fillSeat(roomCode: string): Promise<RoomDto> {
  const body = await request(`/api/rooms/${roomCode}/fill`, {
    method: "POST",
    body: JSON.stringify({ protocolVersion: PROTOCOL_VERSION }),
  });
  return roomResponseSchema.parse(body).room;
}

export async function startGame(roomCode: string): Promise<RoomDto> {
  const body = await request(`/api/rooms/${roomCode}/start`, {
    method: "POST",
    body: JSON.stringify({ protocolVersion: PROTOCOL_VERSION }),
  });
  if (typeof body !== "object" || body === null || !("room" in body)) {
    throw new Error("INVALID_RESPONSE");
  }
  return roomResponseSchema.shape.room.parse(body.room);
}

async function controlGame(roomCode: string, action: string): Promise<RoomDto> {
  const body = await request(`/api/rooms/${roomCode}/${action}`, {
    method: "POST",
    body: JSON.stringify({ protocolVersion: PROTOCOL_VERSION }),
  });
  return roomResponseSchema.parse(body).room;
}

export function pauseGame(roomCode: string): Promise<RoomDto> {
  return controlGame(roomCode, "pause");
}

export function resumeGame(roomCode: string): Promise<RoomDto> {
  return controlGame(roomCode, "resume");
}

export function finishGame(roomCode: string): Promise<RoomDto> {
  return controlGame(roomCode, "finish");
}

export function newGame(roomCode: string): Promise<RoomDto> {
  return controlGame(roomCode, "new-game");
}
