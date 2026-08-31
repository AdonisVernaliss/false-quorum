# Mafia ruleset threat model

## Security properties

The server is authoritative. A browser may request a command but cannot assign a role, advance a
phase, choose a deadline, resolve a vote, or declare a winner. Every player receives a separate
projection. Hidden roles and private investigations must never appear in another player's payload,
including reconnect payloads and post-command broadcasts.

The event history must be deterministic and ordered. Duplicate commands must return their stored
result without applying twice. Two concurrent commands for one game must be serialized.

## Protected assets

- hidden roles, night selections, private ability results, faction allies, and ruleset seed;
- guest session tokens and optional room passwords;
- authoritative snapshots, command results, and event history;
- room membership, player-supplied display names, and discussion messages;
- service availability during phase deadlines.

## Trust boundaries

1. The browser and all HTTP/Socket.IO input are untrusted.
2. A TLS reverse proxy terminates public traffic and forwards HTTP and WebSocket connections to one
   application process.
3. The application process is trusted to validate identity, commands, and projections.
4. PostgreSQL is trusted persistence and must not be publicly reachable.
5. An automated seat is untrusted game logic: it receives only its own projection and the legal
   commands already computed by the ruleset.

## Implemented controls

- Strict Zod schemas reject malformed protocol v2 payloads and cap JSON/WebSocket payloads at 16
  KiB. Chat messages are limited to 500 characters.
- Guest tokens contain 256 random bits. Only SHA-256 digests are stored. Production cookies are
  `HttpOnly`, `Secure`, `SameSite=Strict`, path `/`, and use the `__Host-` prefix. Explicit
  development HTTP origins use an `HttpOnly`, `SameSite=Strict`, host-only cookie without `Secure`;
  production startup rejects a non-HTTPS public origin.
- Room passwords use scrypt with a random per-room salt and constant-time comparison.
- Non-GET API requests and Socket.IO handshakes require an exact allowed Origin.
- The browser receives no authoritative snapshot. Ruleset projection tests recursively verify that
  role and seed fields are absent before the game ends.
- A player may control only the seat bound to the session. A new socket replaces the previous
  controller for that seat.
- Commands include a unique command ID and expected revision. PostgreSQL row locking,
  idempotency records, and monotonic event revisions prevent duplicate or concurrent application.
- Phase deadlines are created server-side. Expiry submits a system command at the current revision.
- Chat is accepted only from a living player during discussion.
- Security headers disable framing, object loading, referrers, camera, microphone, and geolocation;
  responses are not cached.
- Room create/join attempts have a process-local per-address limit.

## Abuse cases and expected result

| Attempt                                              | Expected result                                                  |
| ---------------------------------------------------- | ---------------------------------------------------------------- |
| Read another seat's role through an API or socket    | No endpoint returns another private projection                   |
| Submit a night action while dead or in another phase | Ruleset rejects the command                                      |
| Replay a previously accepted command                 | Stored result returns without a second mutation                  |
| Race two commands at one revision                    | One transaction advances; the other receives a revision conflict |
| Connect without a valid session or allowed Origin    | Handshake is rejected                                            |
| Guess a private-room code                            | Uniform unavailable response; optional password; rate limit      |
| Send chat outside discussion or after death          | Command is rejected                                              |
| Inspect automated-seat input                         | Only that seat's projection and legal command list exist         |

## Known limitations before wider deployment

- Timers, active-connection state, automated-seat controller state, and rate limits are process
  local. Run exactly one application replica. After a restart, the first returning player restarts
  the current phase with a fresh full deadline rather than recovering the original remaining time.
- Guest sessions have a revocation column but no expiry or cleanup policy in this slice.
- Rate limiting is not shared across processes and should be reinforced at the reverse proxy.
- Discussion content has validation but no moderation or retention controls.
- Database encryption, backups, log redaction, network isolation, and denial-of-service protection
  are deployment responsibilities.
- The server stores full authoritative snapshots and events. Database readers are privileged and
  can see hidden state.

These limitations must be resolved before horizontal scaling or an untrusted public deployment.
