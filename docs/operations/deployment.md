# Single-instance deployment

This release is designed for one Node.js application process and PostgreSQL 14 or newer behind a TLS reverse
proxy. Do not run multiple replicas yet: phase timers, active connections, automated-seat state,
and rate limits are process-local.

## Build and configure

```bash
npm ci
npm run verify
cp .env.example .env
npm run build
```

Set every value in `.env`. `PUBLIC_APP_URL` and each comma-separated `ALLOWED_ORIGINS` entry must be
an absolute HTTPS origin with no wildcard. Use a randomly generated `SESSION_SECRET` of at least 32
characters. Give the database account access only to the False Quorum database.

Start the compiled server with:

```bash
npm run start --workspace @false-quorum/server
```

The server applies idempotent SQL migrations before it listens and serves the built web client from
the same origin.

## Reverse proxy contract

- Terminate TLS and redirect plain HTTP to HTTPS.
- Forward `/socket.io/` with WebSocket upgrade headers and long-lived connection timeouts.
- Preserve the request Origin and a trustworthy client address.
- Do not cache `/api/`, `/socket.io/`, `/health`, or `/ready`.
- Apply an additional request-rate limit and a request-body cap no larger than 16 KiB.
- Keep the application port and PostgreSQL private.

## Health and shutdown

- `GET /health` confirms the process is running.
- `GET /ready` confirms PostgreSQL is reachable.
- Route traffic only when readiness returns HTTP 200.
- Send `SIGTERM` and allow the process to close sockets and the database pool before replacement.

## Data and logs

Back up PostgreSQL and test restoration before accepting durable games. Restrict database readers:
authoritative snapshots contain every hidden role and private event. Application and proxy logs
must not record cookies, room passwords, request bodies, chat bodies, snapshots, or projections.

There is no automatic retention in this slice. Establish retention and deletion procedures for
rooms, guest sessions, game history, and chat before a public deployment.

## Release gate

Before release:

1. run `npm ci` and `npm run verify` from a clean checkout;
2. run PostgreSQL integration tests with `DATABASE_URL` set;
3. inspect tracked files and the complete Git history for secrets, prohibited attribution terms,
   private hostnames, contact details, and local filesystem paths;
4. verify exact Origin rejection, secure cookie attributes, reconnect, and player-specific
   projections through the deployed TLS origin;
5. confirm one application replica and tested database backups.
