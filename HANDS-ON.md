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

## Day 2 onward
Added as each day is built.
