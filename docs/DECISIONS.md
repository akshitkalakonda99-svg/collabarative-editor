# Design decisions: why we chose this

Each entry: the choice, the alternatives, why, and the honest downside. These are the answers to "why did you use X?" in an interview. New entries are added as the build goes.

---

## D1. CRDT instead of OT (Operational Transformation)

**Choice:** CRDT (RGA).
**Alternatives:** OT, which is what Google Docs uses; locking (one editor at a time); last-write-wins.
**Why:**
- OT transforms each incoming edit against concurrent ones. It needs a central server deciding order, and the transform functions are notoriously easy to get subtly wrong.
- A CRDT makes every edit commutative, so replicas converge in any delivery order. The server becomes a simple relay plus storage, and offline editing falls out for free.
- Locking and last-write-wins lose work or block people, which defeats the point.
**Downside:** extra metadata per character (ids, tombstones), so more memory than OT. OT is also better proven at Google scale with a central server.

## D2. Write our own RGA instead of using Yjs or Automerge

**Choice:** our own small RGA in `packages/crdt`.
**Alternatives:** Yjs (fast, production-grade, YATA algorithm), Automerge.
**Why:** this is the part interviewers dig into. "I wired up Yjs" can't survive the follow-ups; "I implemented an RGA and proved convergence with randomised tests" can. It is about 300–400 lines, small enough to explain line by line.
**Downside:** slower and more memory-hungry than Yjs (no run-length encoding, no binary encoding). In a real product I would use Yjs, and saying so in the interview is a strength, not a weakness.

## D3. Plain text + Markdown preview, not rich text

**Choice:** plain text CRDT, CodeMirror 6 editor, Markdown preview pane.
**Alternatives:** rich text with TipTap/ProseMirror or Quill.
**Why:** rich text turns the CRDT into a tree with formatting marks, which roughly doubles the hard part without teaching a new idea. Plain text keeps the core understandable.
**Downside:** less flashy demo. Markdown preview covers most of that gap.

## D4. CodeMirror 6 as the editor component

**Alternatives:** a plain textarea, Monaco (VS Code's editor).
**Why:** CodeMirror 6 exposes every change as a precise transaction (from, to, inserted text), which maps cleanly onto CRDT ops, and it supports decorations for remote cursors. A textarea gives no clean change events; Monaco is heavy (several MB).

## D5. Raw WebSockets (`ws`) instead of Socket.IO, polling or SSE

**Why WebSockets at all:** both sides send frequent small messages; polling adds latency and wasted requests; SSE is server→client only.
**Why `ws` over Socket.IO:** Socket.IO adds its own protocol, rooms and reconnection. Writing rooms, heartbeats and reconnection ourselves is a small amount of code and shows we understand them.
**Downside:** we own reconnection and backoff logic.

## D6. Node.js + TypeScript on the server, same language as the client

**Why:** the CRDT package and message types are shared by browser and server, so both sides run identical merge logic. TypeScript catches protocol mismatches at compile time. Node handles many idle WebSocket connections well with its event loop.
**Downside:** CPU-heavy work blocks the event loop; our per-op work is tiny, so this is fine.

## D7. Express for HTTP

**Alternatives:** Fastify, NestJS.
**Why:** most widely known, minimal, easy to explain. NestJS adds structure we don't need.

## D8. PostgreSQL with an append-only op log + periodic snapshots

**Alternatives:** store only the latest text; MongoDB; Redis only.
**Why:**
- Storing only text loses the CRDT ids, so reconnecting offline clients couldn't merge.
- Op log + snapshots is the event-sourcing pattern: cheap writes (append), fast loads (snapshot + short replay), and a full history for free.
- Postgres also fits the relational part (users, documents, memberships) with foreign keys and constraints.
**Downside:** the op log grows; snapshots and compaction keep it bounded.

## D9. Plain SQL with `pg`, no ORM

**Alternatives:** Prisma, Drizzle.
**Why:** six tables and a handful of queries. Raw parameterised SQL is easy to read and to defend, and shows SQL skill. Migrations are numbered `.sql` files.
**Downside:** no generated types; we write small typed query functions by hand.

## D10. Server-side sessions instead of JWT

**Alternatives:** JWT in localStorage, JWT in a cookie.
**Why:** sessions in Postgres can be revoked instantly (log out everywhere, remove a user from a doc). The cookie is httpOnly, so JavaScript, including any injected script, can't read it. The browser sends it automatically on the WebSocket upgrade, which makes socket auth simple.
**Downside:** one database lookup per request. Fine at this scale; could be cached.

## D11. Monorepo with npm workspaces

**Why:** one repo, one CI pipeline, shared packages without publishing. npm workspaces need no extra tooling (no Nx, no Turborepo).

## D12. Testing: Vitest, fast-check, Playwright

- **Vitest** for unit and integration tests (fast, TypeScript-native).
- **fast-check** (property-based testing) for the CRDT: generate thousands of random concurrent edit sequences across 3 replicas, deliver them in random orders, assert all replicas end identical. This is the strongest evidence the merge logic is right.
- **Playwright** for one end-to-end test with two real browsers typing at once.

## D13. Deployment: one Docker image, managed Postgres

**Plan:** single Dockerfile serving the built React app and the API/WebSocket server; Postgres on a managed free tier (Neon or Supabase). Host to be chosen on Day 9 from what supports WebSockets on a free or cheap tier at that time (Render and Fly.io are the candidates; check current pricing then).
**Why one image:** same origin for app and API, so cookies and WebSockets work without CORS complications.

## D14. One CRDT node per UTF-16 code unit (added Day 1)

**Choice:** split inserted text into UTF-16 code units, not Unicode code points or visible characters.
**Why:** CodeMirror and JavaScript strings both measure positions in UTF-16 code units. Matching them means an editor index maps straight onto our index with no conversion bugs.
**Downside:** an emoji like 😀 is two code units, so it becomes two nodes. In theory a concurrent insert could land between the two halves. Editors never split a pair themselves, so this is a rare edge case; a fix would be to group surrogate pairs into one node.

## D15. Array of nodes + Map, not a linked list or tree (added Day 1)

**Choice:** all nodes (tombstones included) in one array in document order, plus a Map from Id to node.
**Why:** easiest structure to read and explain. Every operation is O(n) in document size, which is fine for documents up to tens of thousands of characters.
**Downside:** inserting into the middle of an array shifts everything after it. Production CRDTs use trees or run-length-encoded blocks to get O(log n). We'll measure the real cost on Day 8.

## D16. Reconnect sync by server sequence numbers, not version vectors (added Day 2)

**Choice:** the server numbers every accepted batch (1, 2, 3...). Clients remember the last number they've seen and ask for "everything after N".
**Alternatives:** version vectors (`{site: highest counter seen}`), as originally designed.
**Why:** Lamport counters from one site aren't consecutive, and the pending buffer can hold an older op while a newer one from the same site is applied, so a version vector can wrongly claim an op was seen. A single server-assigned sequence is simpler and exact.
**Downside:** depends on the central server. In a peer-to-peer design, version vectors (or a similar summary) would be needed.

## D17. A snapshot is the list of ops that rebuilds the document (added Day 2)

**Choice:** `toOps()` returns inserts in document order plus deletes for tombstones; nodes store their parent so this is possible.
**Why:** one code path (`applyRemote`) handles live ops, snapshots, and merging a snapshot into a replica that has unsent edits. Nothing special-cased.
**Downside:** a snapshot is bigger than a compact binary encoding. Fine for our document sizes; measured on Day 8.

## D18. Property-based tests with fast-check for the CRDT (added Day 2)

**Why:** concurrency bugs live in interleavings nobody thinks to write by hand. Random scenarios plus shrinking find them and reduce them to a minimal example. Verified by deliberately breaking the tie-break: the test failed within a few runs.

## D19. Persist before acknowledging (added Day 3)

**Choice:** a batch is written to the op log before it's forwarded or acknowledged.
**Alternative:** forward and ack immediately, save in the background.
**Why:** an ack then means "durable". A client can safely forget a batch once acked.
**Downside:** each batch waits for one database write (a few ms locally). Measured on Day 8.

## D20. One promise chain per document (added Day 3)

**Choice:** every join, leave and submit on a room runs through a promise chain, one at a time.
**Why:** sequence numbers stay gap-free and every client sees the same order, without locks.
**Downside:** a slow database write delays the next batch for that document (other documents are unaffected).

## D21. Server rejects ops with unknown dependencies instead of buffering them (added Day 3)

**Why:** the server has every accepted op, so a legitimate op never depends on something it hasn't seen. Buffering junk forever would be a memory leak an attacker could trigger.

## D22. A framework-free client package (added Day 3)

**Choice:** sync logic in `packages/client`, independent of React and CodeMirror; it takes a socket factory.
**Why:** the server's integration tests run the exact client code the browser uses, over real WebSockets.

## D23. Compose remote changes into one CodeMirror transaction (added Day 4)

**Why:** one screen update per batch, and CodeMirror maps the local selection through it, so the user's cursor never jumps.

## D24. Annotate remote transactions (added Day 4)

**Why:** CodeMirror reports local and remote edits through the same update path. The annotation is how the binding tells them apart and avoids echoing remote edits back.

## D25. Sanitise the Markdown preview with DOMPurify (added Day 4)

**Why:** document text comes from other users; rendering it as HTML without sanitising would allow stored XSS.

## D26. No router library (added Day 4)

**Why:** three screens. `history.pushState` plus a `popstate` listener is about ten lines; a library would be more to explain than it saves.
**Downside:** no nested routes or route loaders; we don't need them.

## D27. Snapshot every N ops and when the last person leaves (added Day 5)

**Why:** bounds load time (replay at most N batches) and log size. Snapshotting on leave means a closed document loads from one row.
**Trade-off:** small N = more snapshot writes; large N = longer loads and a bigger log. 500 is a starting point; configurable via `SNAPSHOT_EVERY`.

## D28. A hand-written migration runner (added Day 5)

**Why:** numbered SQL files, each applied once in a transaction, guarded by an advisory lock. About 40 lines, no framework to learn or explain.
**Downside:** no automatic "down" migrations; rollbacks would be new forward migrations.

## D29. In-memory store as a fallback, behind the same interface (added Day 5)

**Why:** tests that aren't about storage run fast without a database, and the app runs with zero setup for a quick demo. Postgres tests run whenever `TEST_DATABASE_URL` is set, and always in CI.

## D30. Graceful shutdown (added Day 5)

**Choice:** on SIGTERM/SIGINT, close all sockets, wait for every room to finish leaving (which saves its snapshot), then close the database pool.
**Why:** a deploy restarts the server; without this, in-flight snapshot writes could be cut off. Found by a test that restarted the server mid-way.

## D31. bcryptjs instead of native bcrypt (added Day 6)

**Why:** pure JavaScript, so installs never need a C toolchain (simpler Docker image and Mac setup).
**Downside:** a few times slower than native bcrypt; irrelevant at our login volume.

## D32. Hash session tokens at rest (added Day 6)

**Why:** the database stores SHA-256(token); a leaked dump can't be replayed as live sessions. SHA-256 is fine here (unlike for passwords) because the token is 256 random bits, so guessing is impossible.

## D33. 404 for documents the user can't access (added Day 6)

**Why:** a 403 would confirm the document exists; 404 reveals nothing.

## D34. Accounts require Postgres; the in-memory store is for tests only (added Day 6)

**Why:** one way to run the app means fewer code paths to explain and maintain. `DATABASE_URL` is required at startup and validated.

## D35. Disconnect sockets when access changes (added Day 6)

**Why:** permissions are checked when a socket joins. Removing a member or deleting a document closes affected sockets immediately, so a removed user can't keep editing through a connection opened earlier.

## D36. Presence is ephemeral and throttled (added Day 7)

**Why:** cursors change constantly and matter only while someone is connected. Storing them would cost a write per cursor move for no benefit. Throttling to one message per 50 ms keeps traffic low with no visible lag.

## D37. Warn on close instead of persisting offline edits across reloads (added Day 7)

**Choice:** a `beforeunload` warning when edits are unconfirmed.
**Why not IndexedDB persistence (yet):** each tab needs a unique site id; restoring saved edits safely needs a cross-tab lock and server support for several site ids per connection. Documented as next step.

## D38. Token-bucket rate limit per WebSocket connection (added Day 8)

**Why:** allows bursts (pastes, reconnect resends) while capping a sustained flood. Drop with an error first; close (4429) only after repeated violations, so a brief spike doesn't disconnect a real user.

## D39. Cap documents at 200,000 nodes (added Day 8)

**Why:** our array-based RGA is O(n) for random-position edits; the cap keeps worst-case edits around 30 µs (measured). Nodes include tombstones, so the cap counts every character ever typed.
**Downside:** a very long-lived document hits the cap. The real fix is a tree-based or run-length-encoded structure.

## D40. Optimise with a counter and a position hint instead of a new data structure (added Day 8)

**Why:** two small changes made typing ~900× faster on long documents while keeping the code readable. Typing near the last position is the common case; random far-away edits stay O(n) and are capped by D39.

## D41. Playwright for end-to-end tests, run in CI (added Day 8)

**Why:** the only way to prove the browser, editor binding, server and database work together is two real browsers editing at once. Runs as a separate CI job so unit tests stay fast.

## D42. One Docker image, one origin (added Day 9)

**Why:** the server serves the built React app, the API and the WebSocket from one URL, so cookies and WebSockets need no CORS setup, and deployment is one service plus a database.
**Downside:** the static files aren't on a CDN; fine for this scale.

## D43. Run TypeScript with tsx in production (added Day 9)

**Why:** no compiled copy of the server and shared packages to keep in sync; the shared packages are consumed as source everywhere.
**Downside:** slightly slower startup and tsx in production dependencies. A bundler (esbuild) would remove both.

## D44. One server instance for now (added Day 9)

**Why:** rooms and sequence counters live in memory. Scaling out needs sticky routing or Redis pub/sub (documented in notes 09).
