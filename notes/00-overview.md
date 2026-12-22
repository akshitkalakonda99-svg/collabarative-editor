# 00. Overview: what we're building and the one big idea

## The project in one paragraph

A web app where several people edit the same text document at the same time and see each other's changes and cursors live, like Google Docs for plain text. You log in, create a document, share it with a friend, and both of you can type at once. If your Wi-Fi drops, you keep typing, and your changes merge in when you're back. Nothing anyone typed gets lost.

How to say it in an interview (30 seconds):
> "I built a real-time collaborative editor. The interesting part is conflict resolution: when two people type at the same spot at the same time, both copies have to end up identical without losing anyone's text. I implemented a CRDT, specifically an RGA, from scratch in TypeScript, and proved it converges with property-based tests that simulate thousands of random concurrent edits. Around it there's a React and CodeMirror frontend, a Node WebSocket server, Postgres with an append-only op log and snapshots, session auth with sharing roles, live cursors, and offline sync."

## Why this is hard (the problem)

Imagine the document is `CAT`. Alice and Bob both have it open.

- Alice inserts `S` at the end → her screen: `CATS`
- At the same moment Bob inserts `H` after `C` → his screen: `CHAT`

Each of them saw their own edit instantly, because waiting for a server on every keystroke feels laggy. Now they exchange edits.

The naive way is to send positions. Alice says "insert S at index 3". Bob receives it, but his document is now `CHAT`, and index 3 is between `A` and `T`, so he gets `CHAST`. Alice applies Bob's "insert H at index 1" and gets `CHATS`. **The two screens now disagree forever.** That's the bug we must avoid.

## The one big idea: give every character a permanent name

Instead of positions, which shift whenever someone types, give every character a unique id that never changes, and describe edits relative to ids.

- Bob's edit becomes: "insert `H` right after the character with id `c1` (the C)."
- Alice's edit becomes: "insert `S` right after the character with id `t1` (the T)."

These instructions stay correct no matter what else was inserted, because ids don't move. Both sides end up with `CHATS`.

What if both insert right after the same character at the same time? Then we need a tie-break that every computer applies the same way: compare the two new ids, and the bigger one goes first. Since everyone uses the same rule, everyone gets the same order.

And deletes? We don't actually remove the character; we mark it "deleted" (a **tombstone**). That way, if someone concurrently inserted something right after it, their instruction still has a character to point at.

That bundle of ideas is a **CRDT** (Conflict-free Replicated Data Type). The particular design is called **RGA** (Replicated Growable Array). Its guarantee: **if every copy receives the same set of edits, in any order, every copy shows the same text.** Chapters 01 and 02 build this from scratch.

## What an id looks like

`(counter, siteId)`
- `siteId`: a random string per browser tab, so two people never produce the same id.
- `counter`: a **Lamport clock**. Each replica keeps a number; whenever it creates a character it uses `max(everything seen so far) + 1`. That makes later edits have bigger counters than the edits they were made on top of.

Comparing ids: bigger counter wins; if counters are equal, compare siteId alphabetically. Simple, deterministic, the same everywhere.

## The pieces of the system

| Piece | What it does | Built on |
|---|---|---|
| CRDT package | Holds the document as characters with ids; merges edits | Our own TypeScript code |
| Editor (browser) | Shows text, turns keystrokes into CRDT edits and back | React, CodeMirror 6 |
| Server | Checks who you are, relays edits to everyone in the document, saves them | Node.js, Express, `ws` |
| Database | Users, documents, who can access what, every edit, snapshots | PostgreSQL |

## The journey of one keystroke

1. You type `x`. CodeMirror says "inserted x at index 12".
2. The binding finds the id of the character at index 11 and creates "insert x after that id". It applies it to your local copy right away, so you see it instantly.
3. The edit goes over a WebSocket (a connection that stays open both ways) to the server.
4. The server checks you're allowed to edit, saves the edit to Postgres, and forwards it to everyone else in the document.
5. Their browsers apply it to their copies, work out which index it landed at, and update their screens without moving their cursors.

## Words to know (you'll be asked about these)

- **Replica**: one copy of the document (each browser has one; the server has one).
- **Convergence**: all replicas ending up identical once they've seen the same edits.
- **Commutative**: order doesn't matter (A then B = B then A).
- **Idempotent**: applying the same edit twice has the same effect as once (handy when a reconnect resends things).
- **Tombstone**: a deleted character kept as an invisible placeholder.
- **Lamport clock**: a counter that gives a consistent "happened before" ordering without synchronised wall clocks.
- **Version vector**: `{siteId: highest counter seen from that site}`, used to work out what edits a reconnecting client is missing.
- **Op log**: the append-only list of every edit, saved in the database.
- **Snapshot**: the full document state saved every so often, so loading doesn't replay millions of edits.

## Check yourself

1. Why do position-based edits break when two people type at once?
2. Two people insert right after the same character at the same moment. How do all copies agree on the order?
3. Why keep deleted characters as tombstones instead of removing them?
4. Why don't we use real clock time (timestamps) to order edits? (Hint: laptops' clocks disagree.)

Next: **01. What a CRDT is; RGA from zero**, written on Day 1 alongside the code.
