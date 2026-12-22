# Hands-on tasks

One small change per milestone, done by Akshit. Each takes 15–45 minutes and is something to talk about in an interview ("I added X" / "I tracked down Y").

How to work: create a branch, make the change, run `npm run check`, push, open a pull request. Claude reviews it.

## Day 0: explain the tie-break (no code)
Read `notes/00-overview.md` and `notes/01-crdt-and-rga.md`. Then write, in 3 sentences in your own words, how two copies agree on the order when two people insert at the same spot at the same time. Send it to Claude.

## Day 1: add a public `length`
The RGA keeps a private `visibleCount` (number of characters you can see) so it never has to rebuild the string just to know the length.

1. In `packages/crdt/src/rga.ts`, add a public getter `get length(): number` that returns it.
2. Add tests in `packages/crdt/test/rga.test.ts`:
   - insert "hello", delete 2 characters, check `length` is 3 and equals `toString().length`;
   - apply the **same remote delete twice** with `applyRemote` and check `length` only went down by one.
3. In `packages/client/src/index.ts`, nothing uses it yet; find one place in `apps/web` or the client that does `.text.length` and switch it to `doc.length`.

What to be able to say afterwards: why "number of nodes" and "length of the text" are different (tombstones), and why idempotent deletes matter for that counter.

## Day 2: break the tie-break, watch the tests catch it
1. In `packages/crdt/src/id.ts`, change `compareIds` so equal counters return `0` instead of comparing sites.
2. Run `npm test -w @collab/crdt`. The convergence property test fails and prints a **counterexample**: the smallest scenario fast-check could find.
3. Read the counterexample and explain, in your own words, why the replicas disagree. (Hint: two inserts with the same counter after the same parent.)
4. Undo your change and confirm the tests pass again.

What to be able to say afterwards: what property-based testing is, what shrinking does, and why ties must be broken the same way on every replica.

## Day 3: write a test for the hello timeout
A connection that never says `hello` should be closed after `helloTimeoutMs` with close code 4408 (see `apps/server/src/ws.ts`). There's no test for it yet.

1. In `apps/server/test/sync.test.ts`, add a test that opens a raw WebSocket, sends nothing, and checks it gets closed with code 4408.
2. You'll need a short timeout so the test is fast: `startServer` doesn't pass `helloTimeoutMs` through yet. Add it to `ServerOptions` and pass it on to `attachWebSockets`.
3. Run `npm test -w @collab/server`.

What to be able to say afterwards: why a server needs timeouts on connections that don't identify themselves (each idle socket uses memory, and an attacker can open thousands).

## Day 4: word and character count
Add a live "123 words · 678 characters" counter to the editor toolbar.

1. `apps/web/src/pages/DocPage.tsx` already receives the text through `onText`. Pass the count into `Editor`, or render it in the header.
2. Count words by splitting on whitespace and ignoring empty strings.
3. Run `npm run dev`, open the same document in two windows, type in one, and watch the count update in both.

What to be able to say afterwards: why the count in the *other* window updates (remote change → CRDT → `onRemoteChange` → `onText`), tracing the whole path.

## Day 5: watch the op log and snapshots in the database
1. Start Postgres (`docker compose up -d`) and the app with `SNAPSHOT_EVERY=20` in `apps/server/.env`.
2. Open a document and type a sentence.
3. In another terminal: `docker compose exec postgres psql -U postgres collab`, then run:
   `SELECT doc_id, seq, jsonb_array_length(ops) FROM doc_ops ORDER BY seq;` and
   `SELECT doc_id, upto_seq, jsonb_array_length(ops) FROM doc_snapshots;`
4. Keep typing and run them again. Watch rows appear in `doc_ops`, then disappear when a snapshot is taken.
5. Close the browser tab and check again: a snapshot is taken when the last person leaves.

Then write down (3–4 sentences) what you'd pick for `SNAPSHOT_EVERY` in production, and why.

What to be able to say afterwards: event sourcing in your own words, and why snapshot + log trimming happen in one transaction.

## Day 6: "log out everywhere"
Add a way to end all of a user's sessions at once (lost laptop, shared computer).

1. In `apps/server/src/auth/sessions.ts`, add `destroyAllFor(userId)` that deletes every session row for that user.
2. In `apps/server/src/routes/auth.ts`, add `POST /api/auth/logout-all`: find the user from the cookie, call it, clear the cookie.
3. Add a test in `apps/server/test/auth.test.ts`: log the same user in twice (two agents), call logout-all from one, and check `/api/auth/me` fails for both.
4. Bonus: a "Log out everywhere" button next to "Log out" in `apps/web/src/pages/DocList.tsx`.

What to be able to say afterwards: why this is one SQL statement with server-side sessions, and what you'd have to build to do the same with JWTs.

## Day 7: fade idle cursor labels
Remote cursors always show the person's name, which gets cluttered. Make a label fade out after 3 seconds without that person moving, and come back when they move.

1. In `packages/client/src/index.ts`, record `movedAt = Date.now()` on a peer when a `presence` message for them arrives (add the field to `RemotePeer`).
2. In `apps/web/src/collab/cursors.ts`, give the label a CSS class like `idle` when `Date.now() - movedAt > 3000`, and add the fading style in `styles.css`.
3. Something has to redraw the cursors after 3 seconds even if nobody moves: add a timer in `Editor.tsx` that calls the existing `refreshCursors()` every second.

What to be able to say afterwards: the path of a cursor update from one keyboard to another person's screen (setSelection → throttle → presence message → room → other client → decoration).

## Day 8: get your own performance numbers
The numbers in `docs/PERFORMANCE.md` were measured on a 4-core cloud machine. Measure on your Mac so the numbers you quote are yours.

1. `npm run bench:crdt -w @collab/server` and `npm run load-test -w @collab/server -- 10 10` (and `-- 50 10`).
2. With Postgres running: `TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/collab_test npm run load-test -w @collab/server -- 50 10`.
3. Add a column "Akshit's Mac" to the tables in `docs/PERFORMANCE.md`.
4. The p50 latency is around 30 ms even with 10 users. Find out why (hint: `flushDelayMs` in `packages/client/src/index.ts`). Change it to 10, rerun, and write 2–3 sentences on the trade-off.

What to be able to say afterwards: where the latency comes from, and what you'd measure next on a real network.

## Day 9: deploy it yourself
Follow `docs/DEPLOY.md`:
1. Run the production image locally first: `docker compose --profile app up --build`, open http://localhost:3001.
2. Create a free Postgres database (Neon) and a web service (Render), set the environment variables, deploy.
3. Test with two accounts in two browsers. Put the live URL at the top of `README.md`.

You need your own accounts for this, so it's yours to do. Check the providers' current free-tier terms first.

What to be able to say afterwards: what happens, step by step, between `git push` and the new version serving traffic, and why the old container gets a SIGTERM.

## Day 10: mock interviews
1. Read `docs/INTERVIEW.md` and `docs/WALKTHROUGH.md`.
2. Ask Claude for a mock interview on this project (one area per session: CRDT, sync, security, persistence).
3. Present the 5-minute walkthrough to a friend or record yourself.

## Checklist
- [ ] Day 0: explain the tie-break
- [ ] Day 1: public `length`
- [ ] Day 2: break the tie-break, read the counterexample
- [ ] Day 3: hello-timeout test
- [ ] Day 4: word and character count
- [ ] Day 5: watch the op log in psql
- [ ] Day 6: log out everywhere
- [ ] Day 7: fade idle cursor labels
- [ ] Day 8: your own performance numbers
- [ ] Day 9: deploy
- [ ] Day 10: two mock interviews
