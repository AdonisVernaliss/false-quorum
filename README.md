# False Quorum

False Quorum is an authoritative social-deduction game engine and web application. The first
ruleset is Classic Mafia for six seats with private rooms, hidden player projections,
server-controlled phases, reconnect, and deterministic automated seats.

## Status

The first vertical slice is under active development. Other games, public matchmaking, voice,
local hosting, and pass-and-play are outside the current release.

## Requirements

- Node.js 22.13 or newer
- npm 10 or newer
- PostgreSQL 16 for server integration tests and production

## Development

```bash
npm install
npm run verify
```

Architecture and security constraints are documented under `docs/`.
