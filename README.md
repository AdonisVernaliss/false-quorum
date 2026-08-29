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
createdb false_quorum
cp .env.local.example .env.local
npm run build
npm run start:local
```

Open `http://localhost:3000`. PostgreSQL must be running before the server starts. The server
applies migrations automatically and serves both the web client and WebSocket endpoint from the
same port.

For a second device on the same network, replace `localhost` in `PUBLIC_APP_URL` with the host
computer's LAN address and add that exact origin to `ALLOWED_ORIGINS`, then rebuild and restart.
Open the same address on both devices. Development sessions support plain HTTP; production requires
HTTPS.

Run the complete validation suite with:

```bash
createdb false_quorum_test
DATABASE_URL=postgresql://127.0.0.1:5432/false_quorum_test npm run verify
```

The PostgreSQL integration test clears its target tables. Always use a dedicated test database;
never point it at the local game database. Without `DATABASE_URL`, that integration test is skipped.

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
