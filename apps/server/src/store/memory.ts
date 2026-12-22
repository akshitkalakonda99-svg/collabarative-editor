import type { Op } from "@collab/crdt";
import type { DocStore, LoadedDoc, StoredBatch } from "./types.js";

/** In-memory DocStore. Same behaviour as the Postgres one, minus durability. */
export class MemoryDocStore implements DocStore {
  private readonly docs = new Map<string, { snapshot: LoadedDoc["snapshot"]; batches: StoredBatch[] }>();

  async loadDoc(docId: string): Promise<LoadedDoc> {
    const d = this.docs.get(docId);
    if (!d) return { snapshot: null, batches: [] };
    return structuredClone({ snapshot: d.snapshot, batches: d.batches });
  }

  async appendBatch(docId: string, seq: number, ops: Op[]): Promise<void> {
    const d = this.entry(docId);
    if (d.batches.some((b) => b.seq === seq) || (d.snapshot && seq <= d.snapshot.uptoSeq)) {
      throw new Error(`duplicate seq ${seq} for ${docId}`);
    }
    d.batches.push({ seq, ops: structuredClone(ops) });
  }

  async saveSnapshot(docId: string, uptoSeq: number, ops: Op[]): Promise<void> {
    const d = this.entry(docId);
    d.snapshot = { uptoSeq, ops: structuredClone(ops) };
    d.batches = d.batches.filter((b) => b.seq > uptoSeq);
  }

  /** For tests: how many log entries are stored. */
  batchCount(docId: string): number {
    return this.docs.get(docId)?.batches.length ?? 0;
  }

  private entry(docId: string) {
    let d = this.docs.get(docId);
    if (!d) {
      d = { snapshot: null, batches: [] };
      this.docs.set(docId, d);
    }
    return d;
  }
}
