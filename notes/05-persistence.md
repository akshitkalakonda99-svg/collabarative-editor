# 05. Persistence: an op log plus snapshots in PostgreSQL

Code: `apps/server/migrations/001_documents_log.sql`, `src/store/postgres.ts`, `src/db/migrate.ts`, `src/config.ts`. Tests: `apps/server/test/postgres.test.ts`.

## What we must store

Not just the text. A reconnecting client may hold edits that point at CRDT ids ("insert after 12@alice"). If we saved only the plain text, those ids would be gone and the edits couldn't be merged. So we store the CRDT itself, as ops.

## The design: event sourcing

**Event sourcing** means storing the list of things that *happened* rather than only the current state. The current state can always be rebuilt by replaying the events. Bank ledgers work this way: the balance is the sum of the transactions.

Two tables:

```sql
doc_ops       (doc_id, seq, site, ops jsonb, created_at)   PRIMARY KEY (doc_id, seq)
doc_snapshots (doc_id, upto_seq, ops jsonb, created_at)    PRIMARY KEY (doc_id, upto_seq)
```

- **`doc_ops`** is the append-only log. Every accepted batch becomes one row, numbered 1, 2, 3... per document. Appending is the cheapest write a database can do.
- **`doc_snapshots`** stores the whole document (as replayable ops, chapter 02) up to some sequence number.

**Loading a document** = latest snapshot + log rows after it. **Snapshotting** happens every 500 ops (configurable with `SNAPSHOT_EVERY`) and when the last person leaves a document.

Without snapshots, opening a document edited for a year would replay millions of rows. With them, it replays at most a few hundred.

## Compaction, safely

When a snapshot is saved, log rows it covers are deleted, in **one transaction**:

```sql
BEGIN;
INSERT INTO doc_snapshots ...;
DELETE FROM doc_ops WHERE doc_id = $1 AND seq <= $2;
DELETE FROM doc_snapshots WHERE doc_id = $1 AND upto_seq < $2;
COMMIT;
```

A transaction is all-or-nothing. If the server crashes between the insert and the delete, the database rolls back, and nothing is lost or duplicated. That's the **A** (atomicity) in ACID.

## The primary key as a safety net

`PRIMARY KEY (doc_id, seq)` means the database *refuses* a second batch 7 for the same document. The serial queue (chapter 03) already prevents it; the constraint guarantees it even if there's a bug. Let the database enforce invariants it can.

## Why jsonb

Ops are stored as JSON (`jsonb`, Postgres's binary JSON). Easy to inspect with SQL (`SELECT ops FROM doc_ops ...`) and easy to debug. A custom binary format would be smaller (decision D17 mentions this); we'll measure the size on Day 8.

## Migrations

Schema changes live in numbered SQL files (`001_...sql`, `002_...sql`). On startup, `migrate()`:
1. takes a Postgres **advisory lock** (so two server instances starting at once don't both migrate),
2. creates `schema_migrations` if missing,
3. runs each file not yet recorded, in order, each in its own transaction, and records it.

Running it twice does nothing the second time. No ORM, no migration framework: 40 lines you can read.

## SQL injection

Every query uses placeholders (`$1, $2`) with values passed separately. The database never parses user-controlled text as SQL, so injection is impossible by construction.

## Configuration

`config.ts` reads environment variables and validates them with zod at startup. The room code works with either store because both implement the same `DocStore` interface; the in-memory one is used by tests. (From Day 6, `DATABASE_URL` is required, because accounts live in Postgres.)

## Local setup

```
docker compose up -d          # starts PostgreSQL 16 on :5432
cp .env.example apps/server/.env
npm run dev
```

## Tests

Postgres tests run when `TEST_DATABASE_URL` is set (CI starts a Postgres service for them). They check: migrations are idempotent, batches round-trip in order, duplicate sequence numbers are rejected, snapshots trim the log, **a document survives a full server restart** (new server, new connection pool, same database), and three concurrent clients converge with Postgres underneath.

## Interview questions
1. **How do you store documents?** Event sourcing: an append-only op log plus periodic snapshots. Load = snapshot + later ops.
2. **Why not just store the text?** Offline clients hold edits referencing CRDT ids; plain text loses them.
3. **How does the log not grow forever?** Snapshots every N ops; the covered rows are deleted in the same transaction.
4. **What if the server crashes mid-snapshot?** The transaction rolls back; the old snapshot and log are intact.
5. **How do you prevent duplicate or out-of-order writes?** Serial queue per document, plus a (doc_id, seq) primary key as a database-level guarantee.
6. **Why no ORM?** Two tables, a handful of queries. Parameterised SQL is clear and shows exactly what runs.

## Check yourself
1. What's the trade-off in choosing `SNAPSHOT_EVERY`? (Hint: write cost vs load time.)
2. Why does the migration runner take an advisory lock?
3. What's the difference between the in-memory store and the Postgres store, from the room's point of view?
