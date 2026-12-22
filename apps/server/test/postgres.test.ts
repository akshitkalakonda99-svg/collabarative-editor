import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { RGA } from "@collab/crdt";
import { migrate } from "../src/db/migrate.js";
import { PgDocStore } from "../src/store/postgres.js";
import { createPool } from "../src/db/pool.js";
import { client, settle, testServer, until } from "./helpers.js";
import { TEST_DB, freshDb, seedDoc } from "./db.js";

describe.skipIf(!TEST_DB)("PostgreSQL storage", () => {
  let pool: Pool;
  beforeAll(async () => {
    pool = await freshDb();
    for (const id of ["d1", "d2", "d3", "restart-doc", "pg-conc"]) await seedDoc(pool, id);
  });
  afterAll(async () => {
    await pool?.end();
  });

  it("migrations are idempotent", async () => {
    expect(await migrate(pool)).toEqual([]);
  });

  it("appends and loads batches in order", async () => {
    const store = new PgDocStore(pool);
    const doc = new RGA("s");
    await store.appendBatch("d1", 1, doc.insert(0, "ab"), "s");
    await store.appendBatch("d1", 2, doc.insert(2, "c"), "s");
    const loaded = await store.loadDoc("d1");
    expect(loaded.snapshot).toBeNull();
    expect(loaded.batches.map((b) => b.seq)).toEqual([1, 2]);
    expect(RGA.fromOps(loaded.batches.flatMap((b) => b.ops)).toString()).toBe("abc");
  });

  it("rejects a duplicate sequence number", async () => {
    const store = new PgDocStore(pool);
    const ops = new RGA("s").insert(0, "x");
    await store.appendBatch("d2", 1, ops, "s");
    await expect(store.appendBatch("d2", 1, ops, "s")).rejects.toThrow();
  });

  it("a snapshot replaces the log it covers", async () => {
    const store = new PgDocStore(pool);
    const doc = new RGA("s");
    await store.appendBatch("d3", 1, doc.insert(0, "hello"), "s");
    await store.appendBatch("d3", 2, doc.delete(0), "s");
    await store.saveSnapshot("d3", 2, doc.toOps());
    await store.appendBatch("d3", 3, doc.insert(4, "!"), "s");
    const loaded = await store.loadDoc("d3");
    expect(loaded.snapshot?.uptoSeq).toBe(2);
    expect(loaded.batches.map((b) => b.seq)).toEqual([3]);
    const rebuilt = RGA.fromOps([...loaded.snapshot!.ops, ...loaded.batches.flatMap((b) => b.ops)]);
    expect(rebuilt.toString()).toBe("ello!");
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM doc_ops WHERE doc_id = 'd3'");
    expect(rows[0].n).toBe(1);
  });

  it("a document survives a full server restart", async () => {
    let { server } = await testServer({ store: new PgDocStore(pool), snapshotEvery: 7 });
    const a = client(server, "restart-doc");
    await settle([a]);
    for (const word of ["durable ", "edits ", "survive ", "restarts"]) {
      a.insert(a.text.length, word);
      a.flush();
    }
    await settle([a]);
    const expected = a.text;
    a.destroy();
    await server.close();

    // A brand-new server process with a brand-new connection pool.
    const pool2 = createPool(TEST_DB!);
    ({ server } = await testServer({ store: new PgDocStore(pool2) }));
    const b = client(server, "restart-doc");
    await until(() => b.status === "connected");
    await until(() => b.text === expected, 3000, "document reloaded");
    b.destroy();
    await server.close();
    await pool2.end();
  });

  it("concurrent clients converge with Postgres underneath", async () => {
    const { server } = await testServer({ store: new PgDocStore(pool), snapshotEvery: 20 });
    const cs = [client(server, "pg-conc"), client(server, "pg-conc"), client(server, "pg-conc")];
    await settle(cs);
    for (let i = 0; i < 30; i++) cs[i % 3]!.insert(0, String(i % 10));
    await settle(cs, 5000);
    expect(cs[0]!.text).toHaveLength(30);
    cs.forEach((c) => c.destroy());
    await server.close();
  });
});
