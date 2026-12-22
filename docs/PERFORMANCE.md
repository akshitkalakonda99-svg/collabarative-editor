# Performance

All numbers below were measured on a 4-core Intel Xeon @ 2.30 GHz cloud machine, Node 22, PostgreSQL 16 on the same machine. Re-run the scripts on your own machine before quoting them (see HANDS-ON.md, Day 8).

## CRDT operations (`npm run bench:crdt -w @collab/server`)

| Scenario | 10k chars | 50k chars | 200k chars |
|---|---|---|---|
| Typing at the end | 0.9 µs/op | 0.8 µs/op | 1.0 µs/op |
| Typing in bursts at random spots | 0.9 µs/op | 5.3 µs/op | 30.9 µs/op |
| Inserting at fully random positions | 3.5 µs/op | 36.7 µs/op | not run |
| Loading a snapshot (whole document) | 13 ms | 51 ms | 271 ms |
| Memory | ~185 bytes/char | ~173 bytes/char | ~175 bytes/char |
| Snapshot size (JSON) | 1.0 MB | 5.1 MB | 20.7 MB |

### Before and after the Day 8 optimisation
The first version was correct but slow on long documents: typing at the end of a 50,000-character document took **758 µs per keystroke** and loading a 200,000-character snapshot took **6.4 s**. Three changes, all small:

1. **A visible-character counter**: bounds checks used to rebuild the whole string (`toString().length`) on every keystroke. Now it's a number kept up to date.
2. **A position hint**: index lookups start from the last position used instead of the beginning. People type near where they just typed, so a lookup usually walks a few nodes.
3. **A "last placed" fast path**: when replaying a snapshot, each character's parent is almost always the character placed just before it, so we check that before searching the array.

Result: **0.8 µs per keystroke at 50k characters (about 900× faster)** and **271 ms to load a 200k-character snapshot (about 24× faster)**. Typing at random places in huge documents is still O(n), because the walk can be long and array inserts shift elements. A tree or run-length encoding (what Yjs does) would fix that; for documents up to the 200k-node limit it's fast enough.

## Real-time latency (`npm run load-test -w @collab/server -- <clients> <seconds>`)

Every simulated user types 5 characters per second at random positions into one shared document, through a real server and real WebSockets. Latency = time from one user making an edit to another user receiving it.

| Users | Store | p50 | p95 | p99 | Converged |
|---|---|---|---|---|---|
| 10 | memory | 33 ms | 37 ms | 38 ms | yes |
| 50 | memory | 52 ms | 72 ms | 81 ms | yes |
| 10 | PostgreSQL | 36 ms | 42 ms | 46 ms | yes |
| 50 | PostgreSQL | 68 ms | 127 ms | 149 ms | yes |

How to read this:
- About **30 ms of every number is deliberate**: the client batches keystrokes for 30 ms before sending (`flushDelayMs`). The server's own overhead with 10 users is roughly 3–6 ms.
- 50 users typing at once into one document means 250 edits per second, each forwarded to 49 people (about 12,000 deliveries per second). Latency grows because one document's batches are processed one at a time (the serial queue, D20), and with Postgres each batch waits for its write (persist-before-ack, D19).
- Clients and server were on the same machine, so this is server overhead, not internet latency. On a real network, add the round-trip time.

## Limits that follow from these numbers
- **200,000 nodes per document** (characters ever typed, including deleted ones): `maxDocNodes`. Keeps worst-case edits around 30 µs.
- **500 ops per batch** and **512 KB per WebSocket message**.
- **Per-connection rate limit**: bursts of 200 messages, 50 per second sustained. Normal typing sends ~30 messages per second at most thanks to batching.
