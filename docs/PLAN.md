# Milestone plan

Status (Dec 22, 2026): all ten days built in one go at Akshit's request; hands-on tasks are collected in HANDS-ON.md to do afterwards.

Ten build days plus mock interviews. "Day N" means the Nth build day, not a date, so the plan survives gaps. Every day ends with: tests passing, CI green, code pushed, a notes chapter, and one hands-on task for Akshit.

Each hands-on task is small (15–45 minutes) and is the thing that makes the project his: he changes real code and can say "I did this, and here's what broke".

| Day | Build | Notes chapter | Hands-on task for Akshit |
|---|---|---|---|
| 0 | Design, decisions, plan | 00 Overview | Read the overview; explain the RGA tie-break rule back in 3 sentences |
| 1 | Monorepo scaffold, CI, CRDT core: ids, Lamport clock, local insert/delete, `toString()`, unit tests | 01 What a CRDT is; RGA from zero | Add a public `length` getter, with an idempotent-delete test |
| 2 | CRDT merging: apply remote ops, causal buffer, idempotency, version vectors, serialise/load; fast-check convergence tests | 02 Why replicas converge; property-based testing | Fix a planted bug in the tie-break comparison that the convergence test catches |
| 3 | Server: Express + ws, rooms, protocol package with zod, relay ops, heartbeats; integration tests with simulated clients | 03 WebSockets and rooms | Add a `peers` count message when someone joins or leaves |
| 4 | Web app: React + Vite + CodeMirror 6, binding between editor changes and CRDT ops, remote cursors, Markdown preview, two tabs editing live | 04 Mapping editor indexes to CRDT ids | Add a live word and character count |
| 5 | Persistence: Postgres schema + migrations, op log, snapshots, load on join, reconnect sync with version vectors; docker-compose | 05 Event sourcing: op log + snapshots | Change the snapshot interval to a config value and explain the trade-off |
| 6 | Auth and sharing: signup/login, bcrypt, sessions, roles, share by email, socket auth on upgrade, document list page | 06 Sessions vs JWT; securing a WebSocket | Add "log out everywhere" (end all of a user's sessions) |
| 7 | Presence and offline: live cursors and selections with colours, who's online, presence throttling, retry, unsaved-edits warning | 07 Presence and offline sync | Fade idle cursor labels after 3 seconds |
| 8 | Hardening and measurement: rate and size limits, validation everywhere, Playwright two-browser test, load test for latency and memory, tombstone compaction | 08 Testing a distributed system; measured numbers | Measure performance on your own Mac and explain the latency |
| 9 | Deploy: Dockerfile, HTTPS/WSS, env config, managed Postgres; README with diagram and demo GIF | 09 Deployment | Do the deploy yourself, following the steps (needs your own accounts) |
| 10 | Interview pack: docs/INTERVIEW.md (~40 questions with answers), RESUME.md bullets from real measured numbers, walkthrough script | 10 How to present this project | First mock interview with Claude |

Stretch (only if time allows, each is a strong extra talking point):
- Horizontal scaling: two server instances fanning out ops through Redis pub/sub.
- Version history: browse and restore old snapshots.
- Swap our RGA for Yjs behind the same interface and benchmark both.

## What is Akshit's to do (only he can)
- Create the GitHub repo and give Claude access before Day 1.
- Accounts for deployment (host + managed Postgres) on Day 9.
- The hands-on tasks and the mock interviews.

## Definition of done (resume-ready)
- Live URL where two people can edit together
- CI green, CRDT convergence property tests, one e2e test
- README with architecture diagram, measured latency and document-size numbers
- Notes 00–10, DECISIONS.md, INTERVIEW.md
- Akshit has completed every hands-on task and at least two mock interviews
