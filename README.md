# Collaborative Editor

A real-time collaborative text editor: several people edit the same document at once, see each other's cursors, and keep editing offline. Concurrent edits are merged by a **CRDT written from scratch** (RGA), not a library.

> Status: built and tested (CI: unit, integration, PostgreSQL, two-browser end-to-end, Docker). Deployment steps: [docs/DEPLOY.md](docs/DEPLOY.md). 

## Stack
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
e2e/                Playwright tests: two real browsers editing together
docs/               design, decisions, performance, deploy, interview prep
notes/              one chapter per milestone, explained from zero
HANDS-ON.md         small changes to make by hand, one per milestone
```

## Run it
Needs Node.js 22 LTS and Docker Desktop (for PostgreSQL).
```
npm install
docker compose up -d                 # PostgreSQL on :5432
cp .env.example apps/server/.env
npm run dev                          # server on :3001, web app on http://localhost:5173
```
Tests:
```
npm run check                        # typecheck + all tests (Postgres tests are skipped without TEST_DATABASE_URL)
docker compose exec postgres createdb -U postgres collab_test
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/collab_test npm run check
npx playwright install chromium && npm run build && npm run e2e   # two-browser tests (uses DATABASE_URL)
```
Open http://localhost:5173, sign up, create a document, and share it with a second account (use a private window).

Or run the production build entirely in Docker: `docker compose --profile app up --build`, then open http://localhost:3001.

## Troubleshooting
Run `npm run doctor` in the project folder. It checks Node, `apps/server/.env`, the database, migrations, whether any account exists, and whether the server is up, and says what to fix.

- **"Wrong email or password" on a fresh setup**: the database starts empty. Use **Sign up** first.
- **"Can't reach the server"**: the server isn't running or crashed at startup. Look at the `[server]` lines in the `npm run dev` terminal.
- **Server says no user "postgres" or the password was rejected**: another PostgreSQL (Homebrew or Postgres.app) is using port 5432. Stop it (`brew services stop postgresql`) and run `docker compose up -d` again.
- **Server says nothing is listening on 5432**: start Docker Desktop, then `docker compose up -d`.

## Numbers (measured, see [PERFORMANCE.md](docs/PERFORMANCE.md))
- ~2,900 random concurrent-editing scenarios checked for convergence on every test run
- 0.8 µs per keystroke in a 50,000-character document
- 50 simultaneous users in one document: 68 ms median, 149 ms p99 edit-to-screen latency (same machine, with PostgreSQL)

## Docs
- [Design](docs/DESIGN.md): architecture, data flow, how concurrent edits merge
- [Decisions](docs/DECISIONS.md): why each choice, and its downside
- [Plan](docs/PLAN.md): milestones
- [Performance](docs/PERFORMANCE.md): benchmarks, load test, limits
- [Deploy](docs/DEPLOY.md): Docker image, Render + Neon steps
- [Notes](notes/README.md): the project explained chapter by chapter
- [Interview prep](docs/INTERVIEW.md), [walkthrough](docs/WALKTHROUGH.md), [resume bullets](docs/RESUME.md)
- [Hands-on tasks](HANDS-ON.md)
