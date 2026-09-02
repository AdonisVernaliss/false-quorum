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
npm start
```

The root start command loads `.env`. The server serializes SQL migrations with a PostgreSQL advisory lock before it listens and serves
the built web client from the same origin. Database pool, cleanup interval, cleanup batch size, and
retention limits are bounded and configurable through `.env.example`.

## Reverse proxy contract

- Terminate TLS and redirect plain HTTP to HTTPS.
- Forward `/socket.io/` with WebSocket upgrade headers and long-lived connection timeouts.
- Preserve the request Origin and a trustworthy client address.
- Do not cache `/api/`, `/socket.io/`, `/health`, or `/ready`.
- Apply an additional request-rate limit and a request-body cap no larger than 16 KiB.
- Keep the application port and PostgreSQL private.

Set `TRUSTED_PROXIES` only to the actual proxy addresses or CIDRs; for a local proxy use `loopback`.
The empty default ignores forwarded addresses. The last trusted proxy must overwrite forwarded
headers. Never trust arbitrary clients or a wildcard. See the
[Express proxy contract](https://expressjs.com/en/guide/behind-proxies/) for address-chain handling.
This prevents all players behind the proxy from sharing one application rate-limit bucket.

## Health and shutdown

- `GET /health` confirms the process is running.
- `GET /ready` confirms PostgreSQL is reachable.
- Route traffic only when readiness returns HTTP 200.
- Send `SIGTERM` and allow the process to close sockets and the database pool before replacement.

## Data and logs

Back up PostgreSQL and test restoration before accepting durable games. Restrict database readers:
authoritative snapshots contain every hidden role and private event. Application and proxy logs
must not record cookies, room passwords, request bodies, chat bodies, snapshots, or projections.

Automatic cleanup runs in small batches. Unstarted inactive rooms expire after 24 hours by default.
Completed or aborted history expires after 30 days and is capped at 20 games per room. Deleting a
room or game also removes its dependent guest sessions, commands, events, and chat. Active games
and paused games are not removed automatically. Reset lobbies with history expire only after that
history reaches the retention limit. Connected rooms are touched in batches once a minute and
before cleanup, so a live finished table is not mistaken for an abandoned one. Database backups remain necessary for the history that must outlive
the configured retention window.

Preparing a new table removes previous guest memberships and their session digests in the same
transaction; only the host remains. Old sockets are disconnected with a localized rejoin notice.
Lobby changes are pushed over the existing connection instead of polling PostgreSQL. Runtime
projections and commands read current snapshots without fetching the full replay archive.

## Release gate

Before release:

1. run `npm ci` and `npm run verify` from a clean checkout;
2. run PostgreSQL integration tests with `DATABASE_URL` set;
3. inspect tracked files and the complete Git history for secrets, prohibited attribution terms,
   private hostnames, contact details, and local filesystem paths;
4. verify exact Origin rejection, secure cookie attributes, reconnect, and player-specific
   projections through the deployed TLS origin;
5. confirm one application replica and tested database backups.
