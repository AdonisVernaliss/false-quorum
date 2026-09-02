# False Quorum

False Quorum is an authoritative multiplayer platform for social-deduction games. Mafia is the
first ruleset. The engine, rooms, sessions, reconnect, persistence and player-specific projections
are separated from Mafia rules so additional rulesets can be introduced without replacing the
multiplayer foundation.

## Current Mafia ruleset

- private rooms for 6–12 seats;
- human-only, solo and mixed rooms with host-controlled empty-seat fill;
- Classic mode with Civilian, Mafia, Doctor and Commissioner;
- Extended mode with Don, Escort, Maniac, Bodyguard and Lawyer as the table grows;
- Commissioner investigation or one shot per game;
- Doctor protection of self or another player, without repeating the same target on consecutive
  nights;
- server-controlled phases and timers, reconnect, public voting records and discussion chat;
- host-controlled pause, resume, early finish and same-room new games;
- fresh tables retain only the host, release guest sessions and clear automated seats;
- deterministic commands and events with persisted snapshots and replay-ready history;
- projections that reveal each hidden role and private result only to its owner;
- English, Russian and German mobile-first interface.

## Requirements

- Node.js 22.13 or newer;
- npm 10 or newer;
- PostgreSQL 14 or newer.

## Local start

PostgreSQL must be running before the application starts. On macOS with the Homebrew PostgreSQL 14
service:

```bash
brew services start postgresql@14
```

First-time setup:

```bash
cd /path/to/false-quorum
npm install
createdb false_quorum
cp .env.local.example .env.local
npm run build
npm run start:local
```

Replace the placeholder `SESSION_SECRET` in `.env.local` with a private random value of at least 32
characters. If the database and `.env.local` already exist, the normal start is:

```bash
npm run build
npm run start:local
```

Open `http://localhost:3000`. The server applies database migrations automatically and serves the
web client and WebSocket endpoint from the same port. Use `npm run start:local`; the lower-level
server workspace command does not load `.env.local` automatically.

Database connections and retention have bounded defaults. Unstarted inactive rooms are removed
after 24 hours. Completed history is kept for up to 30 days and capped at 20 games per room. The
values can be adjusted through the documented variables in `.env.example`.

New games keep the room code and rules, not the previous roster. Other players join again, and
automated seats can be filled again. The host can also clear an existing lobby after confirmation.
Historical games remain separate from the current table and follow the retention limits.

For access from another device on the same trusted network, set `PUBLIC_APP_URL` to the host
computer's LAN address, add the same origin to `ALLOWED_ORIGINS`, rebuild and restart. Production
deployment requires HTTPS.

## Validation

Create a dedicated test database once:

```bash
createdb false_quorum_test
```

Run the complete validation suite:

```bash
DATABASE_URL=postgresql://127.0.0.1:5432/false_quorum_test npm run verify
```

The PostgreSQL integration test clears its target tables. Never point it at the local game database.
Without `DATABASE_URL`, that integration test is skipped.

## Repository layout

- `packages/engine`: pure deterministic command/event engine and replay;
- `packages/ruleset-mafia`: Mafia modes, roles, abilities, phases, projections and win conditions;
- `packages/protocol`: validated protocol v2 DTOs and Socket.IO contracts;
- `packages/bots`: deterministic restricted-information automated-seat controller;
- `apps/server`: rooms, sessions, persistence, timers, sockets and authoritative orchestration;
- `apps/web`: localized React client;
- `db/migrations`: PostgreSQL schema;
- `docs`: architecture, threat model and deployment constraints.

Dedicated LAN mode and pass-and-play are not implemented yet.
