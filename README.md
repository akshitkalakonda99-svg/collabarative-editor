# Collaborative Editor

A real-time collaborative text editor: several people edit the same document at once, see each other's cursors, and keep editing offline. Concurrent edits are merged by a **CRDT written from scratch** (RGA), not a library.

> Status: in progress. Days 1–7 of 10 are done (CRDT, server, sync client, editor, persistence, accounts and sharing, live cursors and offline editing). See [docs/PLAN.md](docs/PLAN.md).

## Planned stack
- **CRDT:** hand-written RGA in TypeScript (`packages/crdt`)
- **Frontend:** React, Vite, CodeMirror 6
- **Backend:** Node.js, Express, `ws` WebSockets
- **Database:** PostgreSQL (append-only op log + snapshots)
- **Tests:** Vitest, fast-check (property-based), Playwright

## Repository layout
```
packages/crdt/      the CRDT: ids, Lamport clock, insert/delete, merging
packages/protocol/  WebSocket message shapes, validated with zod
packages/client/    browser-side sync: batching, acks, reconnect, presence
apps/server/        Express + ws server: rooms, op log, snapshots
apps/web/           React + Vite + CodeMirror 6 editor
docs/            DESIGN.md, DECISIONS.md, PLAN.md
notes/           one chapter per milestone, explained from zero
HANDS-ON.md      small changes made by hand at each milestone
```

## Run it
```
npm install
docker compose up -d                 # PostgreSQL on :5432
cp .env.example apps/server/.env
npm run dev                          # server on :3001, web app on http://localhost:5173
npm run check                        # typecheck + tests
```
Open http://localhost:5173, sign up, create a document, and share it with a second account (use a private window).

## Docs
- [Design](docs/DESIGN.md): architecture, data flow, how concurrent edits merge
- [Decisions](docs/DECISIONS.md): why each choice, and its downside
- [Plan](docs/PLAN.md): milestones
- [Notes](notes/): the project explained chapter by chapter
