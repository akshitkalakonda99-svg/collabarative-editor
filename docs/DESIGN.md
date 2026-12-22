# Collab Editor: Design

A real-time collaborative text editor (think a lightweight Google Docs for plain text / Markdown). Several people open the same document, type at the same time, see each other's cursors, and nobody's edits get lost. Documents survive server restarts, need a login, and can be shared with view or edit rights.

## 1. What it does (scope)

In scope:
- Sign up, log in, log out
- Create, list, rename, delete documents
- Share a document with another user as editor or viewer
- Real-time editing by many users at once, with conflict-free merging
- Live cursors and "who is here" presence
- Offline editing: keep typing while disconnected, changes sync on reconnect
- Persistence: the document is rebuilt exactly after a server restart
- Deployed on the public internet over HTTPS / WSS

Out of scope (on purpose, keeps it explainable):
- Rich text (bold, tables, images). Plain text with Markdown preview only.
- Comments, suggestions mode, version history UI (version history is a stretch goal).
- Many server instances (stretch goal: Redis pub/sub fan-out).

## 2. Architecture

```
 Browser A                    Browser B
 ┌──────────────────┐         ┌──────────────────┐
 │ React UI         │         │ React UI         │
 │ CodeMirror 6     │         │ CodeMirror 6     │
 │   ↕ binding      │         │   ↕ binding      │
 │ CRDT replica     │         │ CRDT replica     │
 │ (our RGA)        │         │ (our RGA)        │
 └──────┬───────────┘         └──────┬───────────┘
        │ HTTPS (REST: auth, doc list, sharing)
        │ WSS   (ops, sync, presence)
        ▼                            ▼
 ┌─────────────────────────────────────────────┐
 │ Node.js server (TypeScript)                 │
 │  Express: /api/auth, /api/docs, /api/share  │
 │  ws: one "room" per open document           │
 │   - auth on WebSocket upgrade (cookie)      │
 │   - in-memory CRDT copy per room            │
 │   - relays ops to others in room            │
 │   - appends ops to Postgres, snapshots      │
 └──────────────────┬──────────────────────────┘
                    ▼
 ┌─────────────────────────────────────────────┐
 │ PostgreSQL                                  │
 │ users, sessions, documents, doc_members,    │
 │ doc_ops (append-only log), doc_snapshots    │
 └─────────────────────────────────────────────┘
```

Repository layout (npm workspaces monorepo):

```
collab-editor/
  packages/crdt/      our RGA CRDT, zero dependencies, heavily tested
  packages/protocol/  shared message types + zod validation schemas
  apps/server/        Express + ws + Postgres
  apps/web/           React + Vite + CodeMirror 6
  notes/              one chapter per milestone, from zero
  DECISIONS.md        why each choice was made
  docs/INTERVIEW.md   likely questions and answers (later)
```

## 3. How concurrent edits are merged (the core idea)

The hard problem: Alice and Bob both type at position 5 at the same moment. Each sees their own edit instantly (no waiting for the server), so for a moment their copies differ. When they exchange edits, both copies must end up identical, and neither person's text may vanish.

We use a CRDT (Conflict-free Replicated Data Type), specifically an RGA (Replicated Growable Array), written by us in `packages/crdt`.

1. **Every character gets a permanent unique id**: `(counter, siteId)`. `siteId` is random per browser tab; `counter` is a Lamport clock (bigger than any counter this replica has seen so far).
2. **Inserts point at an id, not a position.** "Insert 'x' after character (7, alice)" stays true no matter what other people inserted elsewhere. Positions shift; ids don't.
3. **Ties are broken the same way everywhere.** If two characters are inserted after the same parent, the one with the larger id goes first (compare counter, then siteId). Every replica applies the same rule, so they all pick the same order.
4. **Deletes leave a tombstone.** The character stays in the structure, marked deleted, so a concurrent insert that points at it still has somewhere to attach.
5. **Result:** applying the same set of operations in any order gives the same document (operations are commutative and idempotent). That property is what we test hardest, with randomised tests across 3+ replicas.

Delivery order: an insert can only be applied after its parent exists. The server relays ops per room in a single order, which already preserves this, but the CRDT also buffers any op whose parent is missing until the parent arrives. Duplicates are ignored (idempotent), which makes reconnect simple.

Reconnect sync: the server gives each accepted batch a sequence number. On reconnect the client sends the last sequence number it received, and the server replies with the batches after it, or a full snapshot if those were compacted. (The first design used version vectors; see DECISIONS.md D16 for why we changed.)

## 4. Data flow

**Opening a document**
1. `GET /api/docs/:id` with the session cookie: server checks membership.
2. Browser opens `wss://.../ws?doc=:id`. Server checks the cookie again on the upgrade request and the user's role.
3. Server sends a `sync` message: the full document as a snapshot, or only the batches after the client's last sequence number on a reconnect.
4. Client builds its CRDT replica and fills CodeMirror.

**Typing**
1. CodeMirror produces a change ("insert 'hi' at index 12").
2. The binding maps index 12 to the id of the visible character before it, creates CRDT insert ops, applies them locally (instant feedback).
3. Ops are batched (about every 30 ms) and sent over the WebSocket.
4. Server validates (schema, size, role is editor), applies to its room copy, appends to `doc_ops`, broadcasts to the other clients in the room.
5. Other clients apply the ops to their CRDT, convert the changed ids back to text indexes, and dispatch a CodeMirror change. Their cursors are preserved.

**Persistence**
- Every op batch is appended to `doc_ops` (append-only, with a server sequence number).
- Every 500 ops, or when the last person leaves the room, the server writes a snapshot of the full CRDT state to `doc_snapshots` and can delete ops older than it.
- Loading = latest snapshot + replay later ops.

**Presence**
- Cursor position and selection are sent as `presence` messages using CRDT ids (so they stay correct while text shifts). They are broadcast but never stored.

**Offline**
- If the socket drops, the client keeps applying local ops and queues them. On reconnect it sends its last sequence number, merges what it missed, then resends its queue; the CRDT makes the merge automatic.

## 5. Data model (Postgres)

```
users(id uuid pk, email text unique, password_hash text, display_name text, created_at)
sessions(token_hash text pk, user_id fk, expires_at, created_at)   -- SHA-256 of the cookie token
documents(id uuid pk, owner_id fk, title text, created_at, updated_at)
doc_members(doc_id fk, user_id fk, role text check (role in ('owner','editor','viewer')), pk(doc_id,user_id))
doc_ops(doc_id fk, seq bigint, site text, ops jsonb, created_at, pk(doc_id, seq))
doc_snapshots(doc_id fk, upto_seq bigint, ops jsonb, created_at, pk(doc_id, upto_seq))
```

## 6. WebSocket protocol (JSON, validated with zod on both ends)

Client → server: `hello {docId, lastSeq}`, `ops {batch}`, `presence {cursor, selection}`
Server → client: `sync {snapshot?, ops}`, `ops {batch, fromSite}`, `presence {userId, name, color, cursor}`, `peers {list}`, `error {code, message}`

## 7. Security basics

- Passwords hashed with bcrypt; sessions are random ids in an httpOnly, Secure, SameSite=Lax cookie.
- WebSocket upgrade checks the cookie and the Origin header (blocks cross-site WebSocket hijacking).
- Viewers can receive ops but the server rejects ops they send.
- Message size limits and per-connection rate limits; all input validated with zod.
- SQL via parameterised queries only.

## 8. Known limits (good interview material)

- Tombstones grow forever unless compacted; we compact during snapshots only when every known replica has seen the delete (documented, partly implemented).
- One char per CRDT node costs memory (~50–100 bytes per char). Fine for documents up to roughly 100k characters; Yjs avoids this with run-length encoding. Measured numbers go in the README on Day 8.
- Single server: rooms live in one process. Scaling out needs sticky routing or Redis pub/sub (stretch goal).
