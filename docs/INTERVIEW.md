# Interview questions and answers

Answers are short on purpose: say the answer, then stop and let the interviewer pick what to dig into. Each answer points to the chapter in `notes/` with the full story. Practise saying them out loud, in your own words; don't memorise these sentences.

## The project in 30 seconds
> "I built a real-time collaborative text editor, like a small Google Docs. The interesting part is conflict resolution: I implemented a CRDT, specifically an RGA, from scratch in TypeScript, so concurrent edits always converge without losing anyone's text, and I verify that with property-based tests over thousands of random concurrent-editing scenarios. Around it there's a React and CodeMirror frontend, a Node WebSocket server, Postgres storing an append-only op log with snapshots, session auth with per-document roles, live cursors, offline editing, and a Docker deployment. CI runs unit, integration and two-browser end-to-end tests."

## Overview

**1. What does it do?** Several people edit one document at once, see each other's cursors, keep editing offline, and nobody's edits are lost. Accounts, sharing as editor or viewer. (00)

**2. Walk me through the architecture.** Browser: React + CodeMirror, with a local CRDT replica and a sync client. Server: Node with Express for REST and `ws` for WebSockets; one in-memory Room per open document. Postgres: users, sessions, documents, memberships, an op log and snapshots. (DESIGN.md)

**3. What happens when I press a key?** CodeMirror reports the change; the binding turns it into a CRDT insert pointing at the previous character's id and applies it locally (instant). Edits batch for 30 ms and go over the WebSocket. The server checks permission and validity, appends to the op log, applies to its replica, forwards to others, acks. Others apply it and update their editor without moving their cursor. (00, 03, 04)

**4. What was the hardest part?** Making concurrent edits converge, and proving it. Hand-written tests only cover cases you think of, so I used property-based testing to generate thousands of random multi-user scenarios with random delivery orders. (02)

## CRDT and conflict resolution

**5. What's a CRDT?** A data structure whose updates are commutative and idempotent, so every replica converges once it has the same set of updates, regardless of order and with no coordination. (01)

**6. Why a CRDT instead of OT?** OT transforms concurrent operations against each other and needs a central authority plus subtle transform functions. With a CRDT the server is a relay plus storage, and offline editing falls out naturally. The cost is metadata per character. (D1)

**7. How does your RGA work?** Every character has a permanent id (Lamport counter, site id). An insert says "after character X". Concurrent inserts after the same character are ordered by id, the same way everywhere. Deletes are tombstones. (01)

**8. Two people type at the same spot at the same moment. What happens?** Both inserts point at the same parent. The one with the bigger id goes first on every replica. Both survive. (01)

**9. Why Lamport clocks, not timestamps?** Wall clocks drift between machines. A Lamport counter guarantees that anything typed after seeing an edit gets a bigger counter, which is the only ordering needed. (01)

**10. Why keep deleted characters?** A concurrent insert may name the deleted character as its parent. The tombstone keeps that spot. (01)

**11. What's the cost of tombstones?** Memory grows with every character ever typed (~175 bytes per character in my implementation). I cap documents at 200k nodes. A real fix is run-length encoding or garbage collection once every replica has seen the delete. (08)

**12. Why write your own instead of using Yjs?** To understand and be able to explain the core. In production I'd use Yjs: it's faster, uses less memory, and is battle-tested. (D2)

**13. How do you know it converges?** fast-check property tests: three replicas, random edits, random partial deliveries, a final shuffled delivery; assert identical text, nothing pending, idempotent redelivery, snapshot round-trip. About 2,900 scenarios per run. I broke the tie-break on purpose to confirm the test catches it. (02)

**14. What if an op arrives before its parent?** It waits in a pending buffer and is applied once the parent arrives. The server itself rejects such ops, since it has every accepted op. (02, 03)

**15. What if the same op arrives twice?** It's ignored. Inserts are keyed by unique id; deleting a tombstone does nothing. That's what makes retries safe. (02)

## Sync and networking

**16. Why WebSockets?** Low-latency, two-way, server push over one connection. Polling wastes requests and adds delay; SSE is one-way. (03)

**17. How do you keep event order consistent on an async server?** Each document's Room processes joins, leaves and batches through a promise chain, one at a time. Sequence numbers are assigned inside it, so they're gap-free. (03, D20)

**18. What does an ack mean?** The batch is saved in Postgres. I persist before forwarding or acking. (D19)

**19. How does a reconnecting client catch up?** It sends the last sequence number it saw; the server sends batches after it, or a full snapshot if those were compacted. Then the client resends unconfirmed batches; the server drops duplicates. (02, 03)

**20. Why sequence numbers and not version vectors?** With a central server one integer is enough and exact. Version vectors suit peer-to-peer; in my case Lamport counters per site aren't consecutive, so a vector could wrongly claim an op was seen. (D16)

**21. How do you handle a dead connection?** Ping/pong heartbeat every 30 s; unanswered sockets are terminated and leave their room. (03)

**22. How does reconnecting avoid hammering the server?** Exponential backoff with jitter, and auth or access errors (44xx close codes) aren't retried. (03)

**23. How do you show other people's cursors?** Ephemeral presence messages carrying the cursor as a CRDT id; each client converts it to an index when drawing, so it follows the text. Throttled to one message per 50 ms. (07)

## Persistence

**24. How do you store documents?** Event sourcing: an append-only op log plus snapshots every 500 ops and when the last person leaves. Loading is the snapshot plus later ops. (05)

**25. Why not store just the text?** Offline clients hold edits that reference CRDT ids; plain text would lose them. (05)

**26. How does the log stay small?** A snapshot and the deletion of the log rows it covers happen in one transaction. (05)

**27. What if the server crashes mid-write?** The transaction rolls back. And because acks come after the write, a client never discards an edit the server didn't save. (05, D19)

**28. What happens during a deploy?** SIGTERM triggers graceful shutdown: close sockets, let rooms save snapshots, close the pool. Node runs as PID 1 in the container so it actually receives the signal. (05, 09)

## Security

**29. How are passwords stored?** bcrypt, cost 12: slow and salted. (06)

**30. Sessions or JWT?** Server-side sessions: instantly revocable, token hashed in the database, cookie sent automatically on the WebSocket upgrade. (06, D10)

**31. How do you prevent CSRF?** SameSite=Lax cookies, plus an Origin check on state-changing requests. (06)

**32. How is the WebSocket secured?** Origin check on the upgrade (stops cross-site WebSocket hijacking), session cookie authentication, role check per document on `hello`, site-id check on every insert, viewers' ops rejected. (06)

**33. What stops a malicious client?** zod validation on every message, size and batch limits, a token-bucket rate limit per connection, a document size cap. (08)

**34. Tell me about a security bug you found.** An oversized WebSocket message crashed the whole server, because the socket's error event had no listener and Node treated it as uncaught. Found by a test for the size limit; fixed with a per-socket error handler. (08)

**35. XSS?** The Markdown preview renders user-written text as HTML, sanitised with DOMPurify. Session cookies are HttpOnly, so even an XSS bug couldn't read them. An end-to-end test checks an `onerror` payload doesn't run. (04, 06)

## Frontend

**36. How do editor changes become CRDT ops?** Iterate the CodeMirror transaction's changed ranges with a running offset, since each applied change shifts later positions. (04)

**37. How do remote changes avoid moving my cursor?** They're composed into one CodeMirror transaction, which maps the selection through the changes. (04)

**38. How do you avoid echoing remote changes back?** Remote transactions carry an annotation; the outgoing listener ignores them. (04)

## Testing, performance, scaling

**39. How did you test it?** Unit tests per package, property-based tests for the CRDT, integration tests over real WebSockets with the real client, Postgres tests including a full server restart, and Playwright with two browsers editing concurrently. All in CI, plus a job that builds and runs the Docker image. (02, 03, 05, 08)

**40. What's the latency?** About 33 ms median at 10 users on one machine, of which 30 ms is the client's deliberate batching window. At 50 users with Postgres, 68 ms median and 149 ms p99. (PERFORMANCE.md; quote your own Mac's numbers once you've measured them)

**41. How did you make it faster?** A benchmark showed 758 µs per keystroke at 50k characters, because of hidden O(n) work. A length counter and a position hint brought it to 0.8 µs. Property tests made the rewrite safe. (08)

**42. How would you scale it?** Sticky routing by document, or Redis pub/sub fan-out with sequence numbers from the database; rate limits in Redis; a tree-based CRDT for huge documents. (09)

## About you and the project

**43. What would you do differently?** Use Yjs for production. Persist offline edits in IndexedDB with a per-tab site id. Binary encoding for ops instead of JSON (~105 bytes per character now).

**44. What did you learn?** Distributed-systems thinking: idempotency, ordering, what an ack promises. That randomised tests find bugs you'd never write by hand. And that measuring beats guessing (the slow path wasn't where I expected).

**45. How did you build it?** Answer honestly. See the note in RESUME.md.
