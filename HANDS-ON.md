# Hands-on tasks

One small change per milestone, done by Akshit. Each takes 15–45 minutes and is something to talk about in an interview ("I added X" / "I tracked down Y").

How to work: create a branch, make the change, run `npm run check`, push, open a pull request. Claude reviews it.

## Day 0: explain the tie-break (no code)
Read `notes/00-overview.md` and `notes/01-crdt-and-rga.md`. Then write, in 3 sentences in your own words, how two copies agree on the order when two people insert at the same spot at the same time. Send it to Claude.

## Day 1: add `length()`
In `packages/crdt/src/rga.ts`, add a method `length(): number` that returns the number of **visible** characters (tombstones don't count). Don't build the string to do it.

Then add a test in `packages/crdt/test/rga.test.ts`: insert "hello", delete 2 characters, and check `length()` is 3.

Bonus: `checkIndex` currently calls `toString().length`. Switch it to your `length()`.

What to be able to say afterwards: why tombstones mean "number of nodes" and "length of the text" are different numbers.

## Day 2: break the tie-break, watch the tests catch it
1. In `packages/crdt/src/id.ts`, change `compareIds` so equal counters return `0` instead of comparing sites.
2. Run `npm test -w @collab/crdt`. The convergence property test fails and prints a **counterexample**: the smallest scenario fast-check could find.
3. Read the counterexample and explain, in your own words, why the replicas disagree. (Hint: two inserts with the same counter after the same parent.)
4. Undo your change and confirm the tests pass again.

What to be able to say afterwards: what property-based testing is, what shrinking does, and why ties must be broken the same way on every replica.

## Day 3 onward
Added as each day is built.
