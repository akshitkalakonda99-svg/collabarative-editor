import type { Op } from "@collab/crdt";

/** One accepted batch of ops and the sequence number the server gave it. */
export interface StoredBatch {
  seq: number;
  ops: Op[];
}

/** Everything needed to rebuild a document in memory. */
export interface LoadedDoc {
  /** Latest snapshot (ops that rebuild the doc up to `uptoSeq`), if any. */
  snapshot: { uptoSeq: number; ops: Op[] } | null;
  /** Batches after the snapshot, in sequence order. */
  batches: StoredBatch[];
}

/**
 * Where document content lives. Two implementations:
 * - MemoryDocStore: for tests and quick local runs, lost on restart
 * - PgDocStore: PostgreSQL, the real one
 * Rooms only talk to this interface, so they don't care which is used.
 */
export interface DocStore {
  loadDoc(docId: string): Promise<LoadedDoc>;
  /** Append one batch to the op log. Must fail if `seq` already exists. */
  appendBatch(docId: string, seq: number, ops: Op[], site: string): Promise<void>;
  /** Save a snapshot and drop log entries it covers. */
  saveSnapshot(docId: string, uptoSeq: number, ops: Op[]): Promise<void>;
}
