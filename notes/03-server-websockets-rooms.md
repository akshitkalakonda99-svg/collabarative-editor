# 03. The server: WebSockets, rooms, and the sync protocol

Code: `packages/protocol/` (message shapes), `packages/client/` (browser-side sync), `apps/server/src/` (`ws.ts`, `room.ts`, `store/`). Tests: `apps/server/test/sync.test.ts` uses real WebSockets and the real client.

## Why WebSockets

Each keystroke must reach other people within milliseconds, and the server must push edits to browsers whenever they happen.

- **HTTP polling** ("anything new?" every second): slow and wasteful.
- **Server-Sent Events**: server→browser only; edits flow both ways.
- **WebSocket**: one long-lived TCP connection, both sides send whenever they like. It starts as an HTTP request with `Upgrade: websocket`; after that it's a raw two-way message pipe.

We use the plain `ws` library, not Socket.IO, so rooms, heartbeats and reconnection are our own code (decision D5), and we can explain each one.

## The protocol (`packages/protocol`)

Every message is JSON with a `t` field. The shapes are written once as **zod schemas**; TypeScript types come from the same schemas, and both sides validate everything they receive.

Client → server:
- `hello {docId, site, lastSeq}`: "I want this document; I've seen up to batch `lastSeq`."
- `ops {batchId, ops}`: a batch of my edits (max 500 ops).
- `presence {anchor, head}`: my cursor, as CRDT ids.

Server → client:
- `sync {seq, snapshot | batches, clientId, role}`: answer to hello.
- `ops {seq, ops}`: someone else's batch, saved as number `seq`.
- `ack {batchId, seq}`: your batch was saved as number `seq`.
- `peers {peers}`, `presence {...}`, `error {code, message}`.

## A room per document (`room.ts`)

When the first person opens a document, the server loads it into a **Room**: its own CRDT replica (site `"server"`), the op log since the last snapshot, and the list of connections. The `RoomManager` makes sure there's exactly one Room per document (it caches the loading *promise*, so two people opening at the same instant don't load it twice) and unloads it when everyone has left.

### One thing at a time: the serial queue

```ts
private serial(fn) { const next = this.chain.then(fn, fn); this.chain = next.catch(() => {}); return next; }
```

Node runs one piece of JavaScript at a time, but `await` lets other work interleave. Without care, two batches could both read `seq = 7` and both try to save as 8. So every join, leave and submit goes through a promise chain: each job starts only when the previous one finishes. Result: gap-free sequence numbers, and every client sees events in the same order.

### What `submit` does, in order

1. **Permission**: viewers can't edit.
2. **Identity**: every insert must use the sender's own site id, so nobody can forge edits that look like they came from someone else.
3. **Drop duplicates**: ops the room already has (a client resending after reconnect).
4. **Dependency check**: the server has every accepted op, so a real op's parent is either already here or earlier in the same batch. Anything else is rejected, instead of sitting in a buffer forever.
5. **Save first**: append the batch to the op log with the next sequence number. Only then...
6. apply it to the room's replica, forward it to everyone else, and **ack** the sender.

Saving before acknowledging means an ack is a promise: "this edit is safe on disk". It costs a few milliseconds of latency per batch. The alternative (ack first, save in the background) is faster but can lose acknowledged edits if the server crashes.

### Join: snapshot or catch-up

If the client's `lastSeq` is still in the room's in-memory log, it gets only the batches after it. Otherwise (first visit, or the log was compacted) it gets a full snapshot: `rga.toOps()`. Either way the client just calls `applyRemote`.

## The client (`packages/client`)

`CollabClient` has no UI; the editor will sit on top of it (Day 4).

- **Batching**: local ops collect for ~30 ms and go as one message (fewer messages when typing fast). Big pastes are split into batches of 500.
- **Unacked map**: every batch stays in memory until its `ack` arrives.
- **Reconnect**: on disconnect, retry with **exponential backoff plus jitter** (0.5s, 1s, 2s... up to 10s, randomised so a thousand clients don't all reconnect in the same millisecond after a server restart). Close codes 44xx (not logged in, no access) mean "don't retry".
- **After reconnecting**: say hello with `lastSeq`, apply what was missed, then **resend every unacked batch**. If the server had already saved some of them, it just acks again (step 3 above). That's why idempotency matters so much.

## Heartbeats

A laptop that sleeps or loses Wi-Fi often never sends a "close". The server pings every client every 30 seconds; a client that didn't answer the previous ping is terminated, so it leaves its room and others stop seeing a ghost cursor.

## Storage interface

Rooms talk to a `DocStore` interface (`loadDoc`, `appendBatch`, `saveSnapshot`). Today there's an in-memory version; Day 5 adds Postgres behind the same interface, so the room code doesn't change.

## Tests

14 integration tests start a real server on a random port and connect real `CollabClient`s over real WebSockets: two and three clients converging under concurrent typing, document isolation, late joiners, offline edits merging after reconnect, catch-up without a snapshot, duplicate batches saved once, forged site ids rejected, unknown dependencies rejected, malformed messages, presence/peers, snapshot + log compaction, and rebuilding a document after its room was unloaded.

## Interview questions

1. **Why WebSockets over polling?** Low latency and server push in both directions over one connection.
2. **How do you keep ordering consistent when Node is async?** A per-document promise chain processes one batch at a time; sequence numbers are assigned inside it.
3. **What does an ack mean in your system?** The batch is persisted. We save before broadcasting.
4. **What happens if the client never gets the ack?** It keeps the batch and resends after reconnecting; the server recognises the ops as duplicates and just acks.
5. **How do you stop a client forging edits?** Server checks inserts use the sender's site id, checks role, and validates every message with zod.
6. **Dead connections?** Ping/pong heartbeat; unresponsive sockets are terminated.
7. **Why exponential backoff with jitter?** So a server restart doesn't trigger a synchronized flood of reconnects.

## Check yourself
1. Why must the server save a batch before acknowledging it?
2. What would go wrong without the serial queue?
3. Why does the RoomManager store a promise of a Room rather than the Room?
