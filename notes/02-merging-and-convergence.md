# 02. Merging edits from others, and proving it converges

Code: `packages/crdt/src/rga.ts` (`applyRemote`, `toOps`, `idBefore`, `indexAfter`). Tests: `packages/crdt/test/merge.test.ts`, `convergence.property.test.ts`.

## What changed since Day 1

Day 1 could only edit locally. Today a replica can take ops made by *other* replicas and merge them in. Three new problems appear, and each has a small fix.

### Problem 1: the same op arrives twice

After a reconnect, a client may resend ops the server already has. If we applied them twice we'd get "hheelllloo".

**Fix: idempotency.** Every insert has a unique Id. Before applying, check `byId`: if that Id is already there, skip it. A delete of an already-deleted character changes nothing. So applying an op twice has the same effect as once.

### Problem 2: an op arrives before the op it depends on

"Insert `c` after `b`" can arrive before "insert `b`". We can't place `c` yet, because its parent doesn't exist on this replica.

**Fix: a pending buffer.** `tryApply` parks such ops in `pending`. After every batch, `flushPending` retries everything parked, again and again, until a pass makes no progress. The moment `b` arrives, `c` gets placed. Deletes of unknown characters wait the same way.

With our central server this rarely happens (the server forwards ops in one fixed order), but the buffer means correctness doesn't *depend* on the network behaving.

### Problem 3: the editor needs to know what changed

The CRDT knows the new text, but CodeMirror needs instructions like "insert 'x' at index 12". Rebuilding the whole editor on every keystroke would lose the cursor and be slow.

**Fix:** `applyRemote` returns a list of `TextChange`s (`{insert, index, text}` or `{delete, index, length}`), computed from the node's visible position at the moment it was applied. The editor replays them in order.

## Snapshots are just ops

`toOps()` turns the whole replica into a list of ops: one insert per node in document order, then one delete per tombstone. Two neat facts:

1. **Replaying in document order is always safe.** In RGA a node is always somewhere to the right of its parent, so every parent comes before its children in the list.
2. **A snapshot can be merged into an existing replica** with `applyRemote`, because it's just ops and ops are idempotent. A reconnecting client that has unsent local edits doesn't need to throw anything away. It merges the server's snapshot into what it has.

To make this work, each node now remembers its parent (`after`).

## Cursors that don't jump

If my cursor is at index 5 and someone inserts 6 characters at the start, index 5 now points into the wrong text. So cursors are stored as Ids:

- `idBefore(index)`: the Id of the character just before the cursor (or `null` at the start).
- `indexAfter(id)`: turns it back into an index, after other people's edits. If that character was deleted, the cursor falls back to just after the nearest visible character before it.

Day 7 uses this for showing other people's cursors.

## How we know it's correct: property-based testing

Hand-written tests check the cases we thought of. The bugs in distributed systems hide in cases we didn't think of. So we use **fast-check**, a property-based testing library:

1. It generates random **scenarios**: three replicas, up to 60 random actions each (insert random text somewhere, delete a range, or deliver a few queued ops from one replica to another, in order, like a network link).
2. At the end, every op is delivered to every replica in a **random shuffled order** (out of order on purpose, to exercise the pending buffer).
3. It checks **properties** that must hold in every scenario:
   - **Convergence**: all replicas end with identical text and nothing left pending.
   - **Editor view matches**: a plain string updated only from `TextChange`s always equals the CRDT's text.
   - **Idempotency**: redelivering every op changes nothing.
   - **Snapshot round-trip**: `fromOps(toOps())` gives the same nodes in the same order.
   - **Snapshot merge**: merging full snapshots gives the same text as merging ops.
4. It runs about 2,900 scenarios on every `npm test`. If one fails, fast-check **shrinks** it to the smallest example that still fails, which makes debugging fast.

We checked that the tests have teeth: when `compareIds` was broken to ignore the site tie-break, the convergence test failed within a handful of runs, with a two-insert counterexample.

## Why the server uses sequence numbers, not version vectors (decision D16)

The original design said reconnecting clients would send a **version vector** (highest counter seen per site). While building it, a subtle problem showed up: a site's counters aren't consecutive (they jump when it sees bigger counters from others), and an op can be parked in `pending` while a later op from the same site is already applied. A version vector would then claim "I've seen everything up to 12 from Alice" while op 10 is still missing.

We have a central server anyway, so it gives every batch it accepts a **sequence number** (1, 2, 3, ...). A client remembers the last sequence number it received. On reconnect it says "I have up to 57", and the server sends batches 58 onward, or a full snapshot if those were compacted. Version vectors are the right tool for peer-to-peer systems with no central server; we don't need them.

## Interview questions

1. **What happens if an op arrives twice?** Nothing. Inserts are keyed by a unique Id and skipped if present; deleting a tombstone is a no-op. The CRDT is idempotent, so retries are always safe.
2. **What if an op arrives before its parent?** It waits in a pending buffer and is applied as soon as the parent arrives.
3. **How did you test that it converges?** Property-based tests with fast-check: thousands of random multi-replica scenarios with random delivery orders, asserting convergence, idempotency and snapshot round-trips. I also mutated the tie-break to confirm the tests catch it.
4. **Why does replaying a snapshot in document order work?** In RGA every node sits to the right of its parent, so parents always come first.
5. **Why sequence numbers instead of version vectors?** We have a central server that orders everything, so one integer per client is enough. Version vectors matter in peer-to-peer setups.

## Check yourself
1. Why does `flushPending` loop until a pass makes no progress, instead of running once?
2. A client reconnects with unsent edits and receives a full snapshot. Why don't its edits get lost?
3. What does "shrinking" mean in property-based testing, and why is it useful?
