import type { Pool } from "pg";
import type { Op } from "@collab/crdt";
import type { DocStore, LoadedDoc } from "./types.js";

/**
 * DocStore backed by PostgreSQL. Every query is parameterised ($1, $2...),
 * so user-controlled values can never be interpreted as SQL.
 */
export class PgDocStore implements DocStore {
  constructor(private readonly pool: Pool) {}

  async loadDoc(docId: string): Promise<LoadedDoc> {
    const snap = await this.pool.query<{ upto_seq: string; ops: Op[] }>(
      "SELECT upto_seq, ops FROM doc_snapshots WHERE doc_id = $1 ORDER BY upto_seq DESC LIMIT 1",
      [docId],
    );
    const row = snap.rows[0];
    const snapshot = row ? { uptoSeq: Number(row.upto_seq), ops: row.ops } : null;
    const batches = await this.pool.query<{ seq: string; ops: Op[] }>(
      "SELECT seq, ops FROM doc_ops WHERE doc_id = $1 AND seq > $2 ORDER BY seq",
      [docId, snapshot?.uptoSeq ?? 0],
    );
    return { snapshot, batches: batches.rows.map((b) => ({ seq: Number(b.seq), ops: b.ops })) };
  }

  async appendBatch(docId: string, seq: number, ops: Op[], site: string): Promise<void> {
    // The (doc_id, seq) primary key rejects a duplicate sequence number.
    // One round trip also bumps the document's "last edited" time.
    await this.pool.query(
      `WITH ins AS (INSERT INTO doc_ops (doc_id, seq, site, ops) VALUES ($1, $2, $3, $4))
       UPDATE documents SET updated_at = now() WHERE id = $1`,
      [docId, seq, site, JSON.stringify(ops)],
    );
  }

  async saveSnapshot(docId: string, uptoSeq: number, ops: Op[]): Promise<void> {
    // One transaction: either the snapshot is saved AND the log it covers is
    // trimmed, or neither happens. A crash halfway can't lose data.
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "INSERT INTO doc_snapshots (doc_id, upto_seq, ops) VALUES ($1, $2, $3) ON CONFLICT (doc_id, upto_seq) DO UPDATE SET ops = EXCLUDED.ops",
        [docId, uptoSeq, JSON.stringify(ops)],
      );
      await client.query("DELETE FROM doc_ops WHERE doc_id = $1 AND seq <= $2", [docId, uptoSeq]);
      await client.query("DELETE FROM doc_snapshots WHERE doc_id = $1 AND upto_seq < $2", [docId, uptoSeq]);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }
}
