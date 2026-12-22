# Presenting the project (5 minutes)

## 1. The hook (20 s)
"It's a collaborative editor like Google Docs. The hard problem is: two people type at the same spot at the same time, and both screens must end up identical without losing either person's text."

## 2. Demo (60 s)
Two browser windows side by side, two accounts, one shared document.
1. Type in the left window; it appears on the right.
2. Type in both at once, in the same line.
3. Turn off Wi-Fi in one (or use DevTools → Network → Offline), keep typing, turn it back on: everything merges.
4. Show the other person's coloured cursor following their typing.

## 3. Architecture (60 s)
Draw three boxes: browser (React + CodeMirror + CRDT replica), server (Express + WebSockets, one room per document), Postgres (op log + snapshots, users and roles). One arrow per message type: hello/sync, ops/ack, presence.

## 4. The core idea (90 s)
"Every character gets a permanent id: a Lamport counter plus a site id. An insert says 'after character X', not 'at position 5', because positions shift and ids don't. If two inserts land after the same character, the bigger id goes first, the same rule on every machine. Deletes leave tombstones so concurrent inserts still have an anchor. That makes operations commutative and idempotent, so all copies converge."
Then: "I didn't trust hand-written tests for this, so I used property-based testing: thousands of random multi-user scenarios with shuffled delivery. When I broke the tie-break on purpose, it failed in a few runs."

## 5. One trade-off and one number (40 s)
Pick one: "I save every batch before acknowledging it, so an ack means durable; it costs a database write per batch, and at 50 users the p99 is 149 ms." Or the 900× speedup story.

## 6. What you'd do next (20 s)
Yjs for production, IndexedDB for offline across reloads, Redis pub/sub to scale out.

## Likely follow-ups to be ready for
Why not OT? · What's in an op? · What happens on reconnect? · How is the WebSocket authenticated? · How would you scale? · What broke while building it? (the oversized-message crash; the benchmark)
