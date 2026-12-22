# 08. Hardening, testing in real browsers, and measuring

Code: `apps/server/src/token-bucket.ts`, limits in `ws.ts` and `room.ts`, `apps/server/scripts/` (benchmark and load test), `e2e/` (Playwright), `packages/crdt/src/rga.ts` (optimisations). Results: `docs/PERFORMANCE.md`.

## Limits: what a single bad client can't do

Anything a client can send, it can send a million times. Each limit answers "what stops one connection from hurting everyone?"

| Threat | Defence |
|---|---|
| Huge message | `maxPayload` 512 KB: the socket is closed (code 1009) |
| Huge batch | 500 ops max, checked by the zod schema |
| Message flood | Token bucket per connection: burst 200, then 50/s. Over the limit: message dropped with a `rate_limited` error; keep going and the socket is closed (4429) |
| Endless document growth | 200,000 nodes per document (`doc_too_large`) |
| Forged edits | Site-id check and role check (chapters 03, 06) |
| Password guessing | Login rate limit (chapter 06) |

### Token bucket in one paragraph
A bucket holds up to 200 tokens and refills at 50 per second. Each message costs one. A burst (a paste, a reconnect resending queued batches) spends saved-up tokens; a sustained flood empties the bucket and gets refused. It's the same idea API gateways use. Normal typing never gets near it because the client batches keystrokes into one message per 30 ms.

### The bug the limit tests found
The "message too big" test crashed the **whole server**. The `ws` library reports an oversized message as an `error` event on that socket, and Node treats an `error` event with no listener as an uncaught exception. One malicious message could take the server down for everyone. Fix: a one-line `ws.on("error", ...)` per connection. A good interview story: "a test for a limit found a denial-of-service bug."

## End-to-end tests in real browsers (Playwright)

`e2e/collab.spec.ts` drives two real Chromium browsers (separate cookie jars, like two people) against the real server and a real Postgres:
1. Bilal and Asha sign up. Asha creates a document, types, shares it with Bilal.
2. Bilal finds it in his list, opens it, sees Asha's text.
3. **Both type at the same moment**; both screens end with identical text containing both edits; each sees the other's avatar.
4. The Markdown preview renders a heading, and an `<img onerror=...>` XSS attempt does not run.
5. A document's text is still there after a page reload.

These run in CI in their own job (Chromium is downloaded there). Unit and integration tests prove the pieces; this proves the pieces are wired together.

## Measuring: the benchmark found a real problem

`npm run bench:crdt -w @collab/server` times CRDT operations on documents of 1k to 200k characters. The first run showed typing at the end of a 50k-character document took **758 µs per keystroke**, and loading a 200k-character snapshot took **6.4 seconds**: everything was secretly O(n) per keystroke, mostly from rebuilding the whole string just to check its length.

Three small changes (details in PERFORMANCE.md):
1. A running count of visible characters instead of `toString().length`.
2. A position hint: lookups start where the last one ended, because people type near where they just typed.
3. A fast path when the parent is the node placed just before (snapshot replay, pastes).

After: **0.8 µs per keystroke** at 50k characters, **271 ms** to load 200k. The 2,900 random property-test scenarios still pass, which is what made it safe to optimise: the tests check behaviour, not implementation.

## Measuring latency: the load test

`npm run load-test -w @collab/server -- 50 10` starts a server and 50 simulated users all typing into one document, then reports p50/p95/p99 time from an edit being made to every other user receiving it, and checks everyone converged.

Key numbers: 10 users ≈ 33 ms p50, of which ~30 ms is the client's deliberate batching window; 50 users on Postgres ≈ 68 ms p50 and 149 ms p99. The p99 grows with users because one document's batches are processed one at a time and each waits for its database write. That's the cost of decisions D19 (persist before ack) and D20 (serial queue), and you can now say what it costs in milliseconds.

## Tombstones: why we don't delete them (yet)

Deleted characters stay as tombstones forever, so a document that's been heavily edited carries every character ever typed (hence the node limit). Removing a tombstone is only safe once **every replica** has seen the delete and no future op can reference it, which needs knowing about every client, including ones offline for weeks. Real systems either never collect (and compress tombstones, like Yjs) or collect at snapshot time with a coordination protocol. Ours is documented, measured and capped, not solved.

## Interview questions
1. **How do you protect the server from a malicious client?** Message size limit, batch size limit, per-connection token-bucket rate limit, document size cap, schema validation, identity and role checks.
2. **Explain a token bucket.** Capacity plus refill rate; each request costs a token; allows bursts, caps sustained rate.
3. **Tell me about a bug you found.** An oversized WebSocket message crashed the whole process because the socket's error event had no listener. Found by a limit test.
4. **What's your latency, and where does it come from?** ~33 ms p50 at 10 users: 30 ms client batching plus a few ms server. Grows with users due to per-document serial processing and the database write.
5. **How did you make it faster?** Profiled with a benchmark, found O(n) work per keystroke, added a length counter and a position hint: 758 µs to 0.8 µs per keystroke at 50k characters. Property tests made the refactor safe.
6. **How do you test the whole system?** Playwright with two real browsers editing concurrently, in CI.
7. **What would you do about tombstones?** Run-length encode them, or garbage-collect at snapshot time once every replica has acknowledged the delete.

## Check yourself
1. Why doesn't normal typing ever hit the rate limit?
2. Why does p99 latency grow faster than p50 as users increase?
3. Why could we safely rewrite the CRDT's internals for speed?
