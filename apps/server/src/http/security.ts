import type { NextFunction, Request, RequestHandler, Response } from "express";

export const SESSION_COOKIE_NAME = "__Host-fq-session";
export const DEVELOPMENT_SESSION_COOKIE_NAME = "fq-session";

export interface SessionCookieOptions {
  readonly name: string;
  readonly secure: boolean;
}

export const SECURE_SESSION_COOKIE: SessionCookieOptions = {
  name: SESSION_COOKIE_NAME,
  secure: true,
};

export function securityHeaders(): RequestHandler {
  return (_request, response, next) => {
    response.setHeader("cache-control", "no-store");
    response.setHeader(
      "content-security-policy",
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    );
    response.setHeader("permissions-policy", "camera=(), microphone=(), geolocation=()");
    response.setHeader("referrer-policy", "no-referrer");
    response.setHeader("x-content-type-options", "nosniff");
    response.setHeader("x-frame-options", "DENY");
    next();
  };
}

export function exactOrigin(allowedOrigins: readonly string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return (request, response, next) => {
    if (!request.path.startsWith("/api/") || request.method === "GET") {
      next();
      return;
    }
    const origin = request.header("origin");
    if (origin === undefined || !allowed.has(origin)) {
      response.status(403).json({ code: "ORIGIN_NOT_ALLOWED" });
      return;
    }
    next();
  };
}

export class FixedWindowRateLimiter {
  private readonly attempts = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly options: {
      readonly maxAttempts: number;
      readonly windowMs: number;
      readonly maxClients: number;
    },
  ) {}

  allow(key: string, timestamp: number): boolean {
    const current = this.attempts.get(key);
    if (current !== undefined && current.resetAt > timestamp) {
      const next = { ...current, count: current.count + 1 };
      this.attempts.set(key, next);
      return next.count <= this.options.maxAttempts;
    }
    if (current !== undefined) this.attempts.delete(key);

    if (this.attempts.size >= this.options.maxClients) {
      for (const [client, entry] of this.attempts) {
        if (entry.resetAt <= timestamp) this.attempts.delete(client);
      }
      if (this.attempts.size >= this.options.maxClients) return false;
    }

    this.attempts.set(key, { count: 1, resetAt: timestamp + this.options.windowMs });
    return true;
  }
}

export function rateLimit(options: {
  readonly maxAttempts: number;
  readonly windowMs: number;
  readonly maxClients?: number;
  readonly now?: () => number;
}): RequestHandler {
  const limiter = new FixedWindowRateLimiter({
    maxAttempts: options.maxAttempts,
    windowMs: options.windowMs,
    maxClients: options.maxClients ?? 10_000,
  });
  const now = options.now ?? Date.now;
  return (request, response, next) => {
    const key = request.ip ?? "unknown";
    if (!limiter.allow(key, now())) {
      response.status(429).json({ code: "RATE_LIMITED" });
      return;
    }
    next();
  };
}

export function parseCookie(request: Request, name: string): string | null {
  const cookieHeader = request.header("cookie");
  if (cookieHeader === undefined) return null;
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    const key = part.slice(0, separator).trim();
    if (key === name) return decodeURIComponent(part.slice(separator + 1).trim());
  }
  return null;
}

export function setSessionCookie(
  response: Response,
  token: string,
  options: SessionCookieOptions = SECURE_SESSION_COOKIE,
): void {
  const secure = options.secure ? "; Secure" : "";
  response.setHeader(
    "set-cookie",
    `${options.name}=${encodeURIComponent(token)}; Path=/; HttpOnly${secure}; SameSite=Strict`,
  );
}

export function httpErrorHandler(
  error: unknown,
  _request: Request,
  response: Response,
  _next: NextFunction,
): void {
  void _next;
  const status =
    typeof error === "object" && error !== null && "status" in error && error.status === 413
      ? 413
      : 400;
  if (status === 413) {
    response.status(413).json({ code: "INVALID_REQUEST" });
    return;
  }

  const message = error instanceof Error ? error.message : "INTERNAL_ERROR";
  const knownStatus: Readonly<Record<string, number>> = {
    HOST_REQUIRED: 403,
    PLAYERS_NOT_READY: 409,
    GAME_NOT_RUNNING: 409,
    GAME_NOT_PAUSED: 409,
    GAME_NOT_FINISHED: 409,
    ROOM_UNAVAILABLE: 404,
    UNAUTHORIZED: 401,
  };
  const code = message in knownStatus ? message : "INVALID_REQUEST";
  response.status(knownStatus[message] ?? 400).json({ code });
}
