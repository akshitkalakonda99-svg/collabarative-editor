# 01. What a CRDT is, and our RGA from zero

Code for this chapter: `packages/crdt/src/` (about 150 lines). Read it alongside this.

## The problem in one line

Several copies of a document change at the same time on different computers. We need every copy to end up identical once they've all received the same edits, without asking a server for permission on every keystroke.

## CRDT in plain words

A **CRDT** (Conflict-free Replicated Data Type) is a data structure built so that edits can be applied **in any order** and **any number of times**, and every copy still ends up the same.

- Any order → edits are **commutative**.
- Any number of times → edits are **idempotent** (handy when a reconnect resends something).
- Same result everywhere → copies **converge**.

There's no "conflict" to resolve later, because the merge rule is decided in advance and every copy uses it.

## RGA: the CRDT we built

RGA (Replicated Growable Array) is a CRDT for sequences, which is what text is. It rests on three rules.

### Rule 1: every character has a permanent Id (`id.ts`)

```ts
interface Id { counter: number; site: string }
```

- `site` is random per copy, so two copies never create the same Id.
- `counter` comes from a **Lamport clock**: each copy keeps a number and uses "highest counter I've ever seen + 1" for every new character.

Why not use the time of day? Laptop clocks disagree by seconds. A Lamport clock only promises one thing, and it's the thing we need: **if you typed B after seeing A, B's counter is bigger than A's.**

To compare two Ids (`compareIds`), the bigger counter wins, and if counters are equal we compare the site strings. Every copy compares the same way, so every copy agrees which Id is "bigger".

### Rule 2: inserts point at a parent Id, not a position (`ops.ts`)

```ts
{ type: "insert", id, after, value }   // after = parent's Id, or null for "start"
{ type: "delete", id }
```

Positions shift whenever anyone types; Ids never do. "Put `H` after the `C` whose Id is 3@alice" means the same thing on every copy.

### Rule 3: deletes leave tombstones

`delete` just sets `deleted = true`. The node stays in the array, invisible. If someone else concurrently inserted something "after" that character, its parent still exists.

## The heart of it: `integrateInsert`

```ts
let i = op.after === null ? 0 : this.indexOfId(op.after) + 1;
while (i < this.nodes.length && compareIds(this.nodes[i]!.id, op.id) > 0) i++;
this.nodes.splice(i, 0, node);
```

In words:
1. Find the parent. The new character goes somewhere to its right.
2. Walk right **past every node with a bigger Id**.
3. Insert at the first node with a smaller Id (or the end).

Why does step 2 work? The nodes right after the parent fall into two kinds:
- **Concurrent inserts at the same spot with bigger Ids.** They win the tie-break, so they go first. Skip them.
- **Characters typed after those winners.** By the Lamport rule they have even bigger counters, so the same "skip bigger" rule skips them too. The winner's whole run of text stays together.

As soon as we meet a smaller Id, we've passed everything that should come before us.

Why does every copy agree? Each one runs exactly the same walk with exactly the same comparison. Nothing depends on when an edit arrived.

### Worked example

Document `CAT`, Ids `1@a`, `2@a`, `3@a`. Both Alice (site `a`) and Bob (site `b`) insert right after `C`, at the same moment:
- Alice inserts `X` → Id `4@a`, after `1@a`
- Bob inserts `Y` → Id `4@b`, after `1@a`

Same counter, so the site breaks the tie: `"b" > "a"`, so `4@b` is bigger and Bob's `Y` goes first.

On Alice's copy, `X` is already after `C`. `Y` arrives: start after `C`, look at `X` (`4@a`). Is it bigger than `4@b`? No. Stop and insert. Result `CYXAT`.

On Bob's copy, `Y` is already after `C`. `X` arrives: start after `C`, look at `Y` (`4@b`). Is it bigger than `4@a`? Yes, skip it. Next is `A` (`2@a`), smaller, so stop. Result `CYXAT`.

Same text on both. That's convergence.

## Local edits (`rga.ts`)

Editors talk in indexes ("insert at 12"), so `insert(index, text)`:
1. finds the visible node at `index - 1` (skipping tombstones). That's the parent.
2. for each character, makes a fresh Id with `nextId()` (clock + 1) and integrates it.
3. chains the characters: each one's parent is the previous one, so "hi" stays "hi".
4. returns the ops, which is what we'll send to other copies.

`delete(index, count)` collects the visible nodes first (because deleting changes indexes), marks them deleted, and returns one delete op each.

## Tests (`packages/crdt/test/`)

- Id ordering: counter first, site breaks ties, antisymmetric.
- Insert at start, middle, end; ops chain correctly; clock ticks once per character.
- Deletes keep tombstones; indexes skip them.
- Bad indexes throw and change nothing.
- **Model check:** 2,000 random inserts and deletes applied both to our RGA and to a plain JavaScript string. After every step they must match.

Day 2 adds the real test: several copies making random concurrent edits, delivered in random orders, must all end identical.

## Decisions made today (see docs/DECISIONS.md)
- D14: one node per UTF-16 code unit, to match CodeMirror's indexes.
- D15: a plain array plus a Map, O(n) per edit, chosen for clarity.

## Questions an interviewer might ask

1. **What's a CRDT?** A data structure whose updates are commutative and idempotent, so replicas converge regardless of delivery order, without coordination.
2. **Why not timestamps for ordering?** Physical clocks drift. A Lamport clock guarantees that anything typed after seeing an edit gets a bigger counter, which is the only ordering we need.
3. **Two users insert at the same spot. What happens?** Both inserts point at the same parent. The bigger Id goes first, deterministically, on every replica. Neither edit is lost.
4. **Why keep deleted characters?** A concurrent insert may reference them as its parent. Without the tombstone, that insert would have nowhere to go.
5. **Downside of tombstones?** Memory grows with every character ever typed. Fix: garbage-collect tombstones once every replica has seen the delete (Day 8 topic).
6. **Complexity?** O(n) per edit with our array. Production libraries like Yjs use run-length encoding and trees for O(log n).

## Check yourself
1. Why does the walk in `integrateInsert` skip characters typed after a winning concurrent insert, even though they aren't direct siblings?
2. Why does `delete` collect its target nodes before marking any of them?
3. What would break if two replicas accidentally had the same site id?
