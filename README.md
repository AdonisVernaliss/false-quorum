# False Quorum

False Quorum is an authoritative social-deduction game engine and web application. The first
ruleset is Classic Mafia for six seats with private rooms, hidden player projections,
server-controlled phases, reconnect, and deterministic automated seats.

## Included vertical slice

- six-seat Classic Mafia with Civilian, Mafia, Doctor, and Commissioner;
- six human players, or five human players with one deterministic fallback seat;
- private rooms with optional passwords, guest sessions, ready state, and host-controlled start;
- authoritative server timers, voting, reconnect, discussion chat, event history, and replay;
- player-specific projections that keep roles and investigations private;
- English, Russian, and German mobile-first interface.

Other games, wider automated-seat combinations, public matchmaking, voice, local hosting, and
pass-and-play are outside this slice.

## Requirements

- Node.js 22.13 or newer
- npm 10 or newer
- PostgreSQL 16 for server integration tests and production

## Development

```bash
npm install
npm run verify
```

Tests use an in-memory store by default. Set `DATABASE_URL` to include the PostgreSQL integration
tests. The CI workflow provides PostgreSQL 16.

## Repository layout

- `packages/engine`: pure deterministic command/event engine and replay;
- `packages/ruleset-mafia`: Mafia state, commands, roles, phases, projections, and win conditions;
- `packages/protocol`: validated protocol v1 DTOs and Socket.IO contracts;
- `packages/bots`: deterministic restricted-information fallback controller;
- `apps/server`: rooms, sessions, persistence, timers, sockets, and authoritative orchestration;
- `apps/web`: localized React client;
- `db/migrations`: PostgreSQL schema.

The architecture decision, threat model, and single-instance deployment contract are under
`docs/`.
