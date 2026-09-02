# ADR 0001: Shared authoritative runtime with ruleset-owned state

Status: accepted for the first Mafia vertical slice.

## Context

False Quorum needs private multiplayer rooms, reconnect, deterministic replay, strict hidden-role
projections, and automated empty-seat control. The same session and transport layer must remain
usable when another ruleset is added later, without introducing abstractions for mechanics that do
not exist yet.

## Decision

The repository is a TypeScript monorepo with five boundaries:

- `packages/engine` accepts commands, returns events, advances immutable state, and replays event
  history without clocks, networking, storage, or nondeterministic randomness;
- `packages/ruleset-mafia` owns Mafia roles, factions, abilities, phases, legal commands,
  projections, and win conditions;
- `packages/protocol` owns versioned HTTP and Socket.IO payload validation;
- `apps/server` owns rooms, guest sessions, persistence, serialized command processing, timers,
  reconnect, chat, and automated-seat orchestration;
- `apps/web` renders only the player projection supplied by the server.

PostgreSQL stores rooms, memberships, session-token digests, snapshots, game lifecycle state,
accepted and rejected command results, game events, and discussion messages. Each game command
runs under a row lock and is idempotent by `(game_id, command_id)`. Pause remains outside the pure
ruleset state: the server freezes the authoritative timer, persists the remaining duration, and
rejects commands until the host resumes. Early finish is recorded without manufacturing a winner
or revealing hidden roles.

The first deployment uses one application process. This matches the current process-local timer,
connection, and rate-limit state.

## Generic boundaries now

The engine contract, ruleset identity/version, commands, events, projections, roles, abilities,
factions, phases, and win conditions are generic because Mafia already needs those seams.
Transport DTOs and persisted records include ruleset identity and protocol version.

## Deferred boundaries

There is no generic action graph, scripting language, rules editor, plugin loader, universal map,
inventory, or multi-ruleset lobby. There is also no distributed timer coordinator or Socket.IO
adapter. Those would solve requirements that are not present in this slice.

## Consequences

Mafia can evolve without coupling its hidden state to the client or transport. A later ruleset can
reuse rooms, sessions, persistence, reconnect, and command serialization after a concrete second
ruleset reveals the smallest additional contract. Horizontal scaling remains blocked until timers,
connections, and rate limits move to shared coordination.
