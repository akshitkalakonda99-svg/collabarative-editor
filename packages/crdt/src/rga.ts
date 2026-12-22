import { compareIds, idKey, randomSiteId, type Id } from "./id.js";
import type { DeleteOp, InsertOp, Op } from "./ops.js";

/** One character in the sequence. Deleted characters stay as tombstones. */
interface Node {
  readonly id: Id;
  readonly value: string;
  deleted: boolean;
}

/**
 * RGA (Replicated Growable Array): a sequence CRDT for text.
 *
 * Storage is deliberately simple so it can be explained line by line:
 * - `nodes` holds every character ever inserted, in document order,
 *   including tombstones.
 * - `byId` finds a node from its Id quickly.
 *
 * Local edits (insert/delete by visible index) produce Ops. Those Ops are what
 * get sent to other replicas. Applying remote Ops arrives on Day 2.
 */
export class RGA {
  readonly site: string;
  private clock = 0;
  private readonly nodes: Node[] = [];
  private readonly byId = new Map<string, Node>();

  constructor(site: string = randomSiteId()) {
    if (site.length === 0) throw new Error("site id must not be empty");
    this.site = site;
  }

  /** The visible text (tombstones skipped). */
  toString(): string {
    let out = "";
    for (const node of this.nodes) if (!node.deleted) out += node.value;
    return out;
  }

  /** Current Lamport clock value of this replica. */
  get lamport(): number {
    return this.clock;
  }

  // ---------------------------------------------------------------------------
  // Local edits: index-based, the way an editor describes changes.
  // ---------------------------------------------------------------------------

  /** Insert `text` so that its first character ends up at visible `index`. */
  insert(index: number, text: string): InsertOp[] {
    this.checkIndex(index, true);
    const ops: InsertOp[] = [];
    // The character just before the insertion point (null = start of doc).
    let after: Id | null = index === 0 ? null : this.visibleNodeAt(index - 1).id;
    // One node per UTF-16 code unit, so our indexes match the editor's
    // (CodeMirror and JavaScript strings both count UTF-16 code units).
    for (let k = 0; k < text.length; k++) {
      const value = text[k]!;
      const op: InsertOp = { type: "insert", id: this.nextId(), after, value };
      this.integrateInsert(op);
      ops.push(op);
      after = op.id; // the next character goes after this one
    }
    return ops;
  }

  /** Delete `count` visible characters starting at visible `index`. */
  delete(index: number, count = 1): DeleteOp[] {
    if (count < 0) throw new RangeError("count must be >= 0");
    if (count === 0) return [];
    this.checkIndex(index, false);
    this.checkIndex(index + count - 1, false);
    // Collect targets first: deleting changes visible indexes.
    const targets: Node[] = [];
    for (let i = 0; i < count; i++) targets.push(this.visibleNodeAt(index + i));
    const ops: DeleteOp[] = [];
    for (const node of targets) {
      node.deleted = true;
      ops.push({ type: "delete", id: node.id });
    }
    return ops;
  }

  // ---------------------------------------------------------------------------
  // Core RGA logic.
  // ---------------------------------------------------------------------------

  /** A fresh Id: one more than any counter this replica has seen. */
  private nextId(): Id {
    this.clock += 1;
    return { counter: this.clock, site: this.site };
  }

  /**
   * Place an insert into the sequence. This is the heart of RGA.
   *
   * 1. Find the parent (`op.after`); the new node goes somewhere after it.
   * 2. Walk right past every node whose Id is BIGGER than the new Id.
   *    Those are concurrent inserts at the same spot that win the tie-break,
   *    plus everything typed after them (which always has even bigger
   *    counters, thanks to the Lamport clock).
   * 3. Stop at the first node with a SMALLER Id and insert there.
   *
   * Every replica runs the same walk with the same comparison, so every
   * replica puts the node in the same place.
   */
  private integrateInsert(op: InsertOp): void {
    if (this.byId.has(idKey(op.id))) return; // already applied: idempotent
    let i = op.after === null ? 0 : this.indexOfId(op.after) + 1;
    while (i < this.nodes.length && compareIds(this.nodes[i]!.id, op.id) > 0) i++;
    const node: Node = { id: op.id, value: op.value, deleted: false };
    this.nodes.splice(i, 0, node);
    this.byId.set(idKey(op.id), node);
    this.clock = Math.max(this.clock, op.id.counter);
  }

  private indexOfId(id: Id): number {
    const node = this.byId.get(idKey(id));
    if (node === undefined) throw new Error(`unknown id ${idKey(id)}`);
    return this.nodes.indexOf(node);
  }

  /** The node shown at visible position `index` (skipping tombstones). */
  private visibleNodeAt(index: number): Node {
    let seen = 0;
    for (const node of this.nodes) {
      if (node.deleted) continue;
      if (seen === index) return node;
      seen++;
    }
    throw new RangeError(`index ${index} out of range`);
  }

  private checkIndex(index: number, allowEnd: boolean): void {
    if (!Number.isInteger(index) || index < 0) throw new RangeError(`bad index ${index}`);
    const visible = this.toString().length;
    const max = allowEnd ? visible : visible - 1;
    if (index > max) throw new RangeError(`index ${index} out of range (length ${visible})`);
  }

  /** For tests and debugging: every node including tombstones. */
  debugNodes(): ReadonlyArray<Readonly<Node>> {
    return this.nodes;
  }
}

export type { Op };
