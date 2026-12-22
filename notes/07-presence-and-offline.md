# 07. Presence (live cursors) and working offline

Code: `packages/client/src/index.ts` (`setSelection`, `peerCursors`, reconnect logic), `apps/server/src/room.ts` (`presence`, `broadcastPeers`), `apps/web/src/collab/cursors.ts`, `Editor.tsx`. Tests: presence tests in `apps/server/test/sync.test.ts`, throttling in `packages/client/test/client.test.ts`.

## Presence: who's here and where they are

Two kinds of messages, both **ephemeral** (never saved to the database):

- **`peers`**: the list of people in the document (name, colour). Sent to everyone whenever someone joins or leaves. Colours are handed out from a palette per connection.
- **`presence`**: one person's cursor and selection.

### Cursors are CRDT ids, not indexes

If Bilal's cursor were sent as "index 5" and Asha then typed 6 characters at the start, index 5 would point at the wrong place. So a cursor is sent as **the id of the character just before it** (`idBefore`). Each client converts it back to an index when drawing (`indexAfter`). The cursor moves with the text automatically; there's a test for exactly this. If that character gets deleted, the cursor falls back to the nearest visible character before it.

### Newcomers and leavers
- The room remembers each connection's last cursor, so someone who joins later immediately sees where everyone is.
- When a socket closes (or the heartbeat kills a dead one), the room broadcasts a new peer list and the cursor disappears.

### Throttling
Holding an arrow key moves the cursor ~30 times a second. Other people only need the latest position, a few times a second. The client sends at most one presence message per 50 ms (always the newest position) and skips sending if nothing changed. Less traffic, same experience.

### Drawing them
In CodeMirror, a remote cursor is a **widget decoration** (a coloured bar with the person's name) and a remote selection is a **mark decoration** (a translucent background). They're rebuilt whenever peers move and mapped through local edits in between.

## Offline: keep working, sync later

What happens when the Wi-Fi drops:
1. The socket closes. The status shows **Offline: keep typing, changes will sync**.
2. Typing keeps working: every edit is applied to the local CRDT and queued.
3. The client retries with exponential backoff and jitter. A **Retry now** button skips the wait.
4. On reconnect: `hello` with `lastSeq`, apply everything missed, then resend every unconfirmed batch. The CRDT merges both sides; the server drops duplicates.

A test cuts one client's connection, has it type while offline while another client keeps typing, and checks both end up identical with both sets of edits.

### Not losing edits when the tab closes
Unconfirmed edits live only in that tab's memory. If you close the tab while offline they'd be lost, so the editor shows the browser's "Leave site? Changes may not be saved" prompt whenever there are unconfirmed edits (`beforeunload`). The toolbar also shows "N unsaved" while edits are in flight.

### What we deliberately didn't build: surviving a page reload offline
Saving the unconfirmed edits in IndexedDB would let them survive a reload. The catch: every tab needs its own CRDT site id, or two tabs would create identical ids. A restored tab would need to resend edits under its *old* site id (which the server currently rejects, because inserts must match the connection's site), and two tabs restoring the same saved state would collide. Doing it properly means claiming the saved state with the Web Locks API and letting the server accept a list of site ids per connection. It's a good "what would you add next?" answer.

## Interview questions
1. **How do you show other users' cursors?** Ephemeral presence messages with the cursor as a CRDT id, converted to an index on render, drawn as CodeMirror decorations.
2. **Why send cursors as ids?** So they stay attached to the right text while others edit.
3. **Are cursors stored?** No. Only in memory on the server, so newcomers see them; dropped when the person leaves.
4. **How do you avoid flooding the server with cursor updates?** Throttle to one per 50 ms, latest position wins, skip unchanged.
5. **What happens if I lose connection mid-sentence?** You keep typing; edits queue locally; on reconnect the client catches up by sequence number and resends unconfirmed batches; the CRDT merges.
6. **What if I close the tab while offline?** The browser warns you. Persisting across reloads is the next step (IndexedDB plus per-tab site ids).

## Check yourself
1. What would go wrong if presence were sent as plain indexes?
2. Why does the room store each connection's last cursor?
3. Why can't two tabs share one saved CRDT state with the same site id?
