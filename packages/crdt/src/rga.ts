import { compareIds, idKey, randomSiteId, type Id } from "./id.js";
import type { DeleteOp, InsertOp, Op } from "./ops.js";

/** One character in the sequence. Deleted characters stay as tombstones. */
interface Node {
  readonly id: Id;
  /** The parent this character was inserted after (null = start of document). */
  readonly after: Id | null;
  readonly value: string;
  deleted: boolean;
}

/**
 * A change to the visible text, in editor terms (indexes).
 * `applyRemote` returns these so the editor can update its own text
 * without rebuilding the whole document.
 * Each change's index is relative to the text right after the previous change.
 */
export type TextChange =
  | { readonly type: "insert"; readonly index: number; readonly text: string }
  | { readonly type: "delete"; readonly index: number; readonly length: number };

/**
 * RGA (Replicated Growable Array): a sequence CRDT for text.
 *
 * Storage is deliberately simple so it can be explained line by line:
 * - `nodes` holds every character ever inserted, in document order,
 *   including tombstones.
 * - `byId` finds a node from its Id quickly.
 * - `pending` holds remote ops that arrived before the op they depend on.
 *
 * Local edits (insert/delete by visible index) produce Ops to send to others.
 * Remote Ops are merged with `applyRemote`, in any order, any number of times.
 */
export class RGA {
  readonly site: string;
  private clock = 0;
  private readonly nodes: Node[] = [];
  private readonly byId = new Map<string, Node>();
  private pending: Op[] = [];
  /** Number of visible (non-deleted) characters, kept up to date on every change. */
  private visibleCount = 0;
  /**
   * A remembered position: `visibleBefore` visible characters come before
   * array index `arrayIndex`. People edit near where they last edited, so
   * index lookups start from here and usually walk only a few nodes instead
   * of scanning from the start. Kept correct on every insert and delete.
   */
  private hint = { arrayIndex: 0, visibleBefore: 0 };
  /** Array index of the node inserted most recently (a fast-path guess, verified before use). */
  private lastPlaced = -1;

  constructor(site: string = randomSiteId()) {
    if (site.length === 0) throw new Error("site id must not be empty");
    this.site = site;
  }

  /** Rebuild a replica from a snapshot (see `toOps`). */
  static fromOps(ops: readonly Op[], site?: string): RGA {
    const doc = new RGA(site);
    doc.applyRemote(ops);
    return doc;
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

  /** Number of remote ops waiting for an op they depend on. */
  get pendingCount(): number {
    return this.pending.length;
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
    let afterIndex = index === 0 ? -1 : this.hint.arrayIndex; // visibleNodeAt leaves the hint on that node
    // One node per UTF-16 code unit, so our indexes match the editor's
    // (CodeMirror and JavaScript strings both count UTF-16 code units).
    for (let k = 0; k < text.length; k++) {
      const value = text[k]!;
      const op: InsertOp = { type: "insert", id: this.nextId(), after, value };
      afterIndex = this.integrateInsert(op, afterIndex).arrayIndex;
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
      this.markDeleted(node, this.nodes.indexOf(node));
      ops.push({ type: "delete", id: node.id });
    }
    return ops;
  }

  // ---------------------------------------------------------------------------
  // Remote edits: merging ops from other replicas.
  // ---------------------------------------------------------------------------

  /**
   * Merge ops created by other replicas.
   *
   * - Ops already applied are ignored (idempotent), so resending is safe.
   * - An op whose dependency hasn't arrived yet (an insert whose parent is
   *   unknown, or a delete of an unknown character) waits in `pending` and is
   *   applied automatically once the dependency arrives.
   *
   * Returns the visible text changes, in order, for updating an editor.
   */
  applyRemote(ops: readonly Op[]): TextChange[] {
    const changes: TextChange[] = [];
    for (const op of ops) this.tryApply(op, changes);
    this.flushPending(changes);
    return changes;
  }

  /** True if a character with this Id has been applied (deleted or not). */
  hasId(id: Id): boolean {
    return this.byId.has(idKey(id));
  }

  /** True if this op has already been applied (or is already waiting). */
  has(op: Op): boolean {
    const node = this.byId.get(idKey(op.id));
    if (op.type === "insert") {
      return node !== undefined || this.pending.some((p) => p.type === "insert" && sameId(p.id, op.id));
    }
    if (node !== undefined) return node.deleted;
    return this.pending.some((p) => p.type === "delete" && sameId(p.id, op.id));
  }

  /**
   * A snapshot of the whole replica as a list of ops: one insert per node in
   * document order (a node always comes after its parent, so this order is
   * always safe to replay), then one delete per tombstone.
   * `RGA.fromOps(doc.toOps())` rebuilds an identical replica, and
   * `other.applyRemote(doc.toOps())` merges this replica into another one.
   */
  toOps(): Op[] {
    const inserts: Op[] = [];
    const deletes: Op[] = [];
    for (const n of this.nodes) {
      inserts.push({ type: "insert", id: n.id, after: n.after, value: n.value });
      if (n.deleted) deletes.push({ type: "delete", id: n.id });
    }
    return [...inserts, ...deletes];
  }

  // ---------------------------------------------------------------------------
  // Cursor helpers: positions that survive other people's edits.
  // ---------------------------------------------------------------------------

  /** Id of the visible character just before `index` (null = start). */
  idBefore(index: number): Id | null {
    if (index <= 0) return null;
    return this.visibleNodeAt(Math.min(index, this.visibleCount) - 1).id;
  }

  /**
   * Visible index just after the character `id` (the inverse of `idBefore`).
   * If that character has been deleted, the cursor stays where it was:
   * just after the nearest visible character before it.
   * Unknown ids map to the start.
   */
  indexAfter(id: Id | null): number {
    if (id === null) return 0;
    const target = this.byId.get(idKey(id));
    if (target === undefined) return 0;
    let count = 0;
    for (const node of this.nodes) {
      if (!node.deleted) count++;
      if (node === target) return count;
    }
    return count;
  }

  // ---------------------------------------------------------------------------
  // Core RGA logic.
  // ---------------------------------------------------------------------------

  /** A fresh Id: one more than any counter this replica has seen. */
  private nextId(): Id {
    this.clock += 1;
    return { counter: this.clock, site: this.site };
  }

  /** Apply one remote op now if possible; otherwise park it in `pending`. */
  private tryApply(op: Op, changes: TextChange[]): boolean {
    if (op.type === "insert") {
      if (this.byId.has(idKey(op.id))) return true; // duplicate
      if (op.after !== null && !this.byId.has(idKey(op.after))) {
        if (!this.has(op)) this.pending.push(op);
        return false;
      }
      const { arrayIndex } = this.integrateInsert(op);
      changes.push({ type: "insert", index: this.visibleBefore(arrayIndex), text: op.value });
      return true;
    }
    const node = this.byId.get(idKey(op.id));
    if (node === undefined) {
      if (!this.has(op)) this.pending.push(op);
      return false;
    }
    if (!node.deleted) {
      const arrayIndex = this.nodes.indexOf(node);
      const index = this.visibleBefore(arrayIndex);
      this.markDeleted(node, arrayIndex);
      changes.push({ type: "delete", index, length: 1 });
    }
    return true;
  }

  /** Keep retrying parked ops until a full pass makes no progress. */
  private flushPending(changes: TextChange[]): void {
    let progress = true;
    while (progress && this.pending.length > 0) {
      progress = false;
      const waiting = this.pending;
      this.pending = [];
      for (const op of waiting) {
        if (this.tryApply(op, changes)) progress = true;
      }
    }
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
  private integrateInsert(op: InsertOp, parentIndex?: number): { node: Node; arrayIndex: number } {
    let i = op.after === null ? 0 : (parentIndex ?? this.indexOfId(op.after)) + 1;
    while (i < this.nodes.length && compareIds(this.nodes[i]!.id, op.id) > 0) i++;
    const node: Node = { id: op.id, after: op.after, value: op.value, deleted: false };
    this.nodes.splice(i, 0, node);
    this.byId.set(idKey(op.id), node);
    this.clock = Math.max(this.clock, op.id.counter);
    this.visibleCount++;
    this.lastPlaced = i;
    // Keep the hint pointing at the same node it pointed at before.
    if (i <= this.hint.arrayIndex) {
      this.hint.arrayIndex++;
      this.hint.visibleBefore++;
    }
    return { node, arrayIndex: i };
  }

  private markDeleted(node: Node, arrayIndex: number): void {
    if (node.deleted) return;
    node.deleted = true;
    this.visibleCount--;
    if (arrayIndex < this.hint.arrayIndex) this.hint.visibleBefore--;
  }

  private indexOfId(id: Id): number {
    const node = this.byId.get(idKey(id));
    if (node === undefined) throw new Error(`unknown id ${idKey(id)}`);
    // Fast path: when replaying a snapshot or a pasted run, the parent is
    // almost always the node we placed last.
    if (this.nodes[this.lastPlaced] === node) return this.lastPlaced;
    return this.nodes.indexOf(node);
  }

  /** How many visible characters come before array position `arrayIndex`. Walks from the hint. */
  private visibleBefore(arrayIndex: number): number {
    let { arrayIndex: i, visibleBefore: v } = this.hint;
    while (i < arrayIndex) {
      if (!this.nodes[i]!.deleted) v++;
      i++;
    }
    while (i > arrayIndex) {
      i--;
      if (!this.nodes[i]!.deleted) v--;
    }
    this.hint = { arrayIndex: i, visibleBefore: v };
    return v;
  }

  /** The node shown at visible position `index` (skipping tombstones). Walks from the hint. */
  private visibleNodeAt(index: number): Node {
    if (index < 0 || index >= this.visibleCount) throw new RangeError(`index ${index} out of range`);
    let { arrayIndex: i, visibleBefore: v } = this.hint;
    // Walk back while the target is before us...
    while (v > index) {
      i--;
      if (!this.nodes[i]!.deleted) v--;
    }
    // ...then forward to the first visible node with exactly `index` visible nodes before it.
    while (i < this.nodes.length) {
      const node = this.nodes[i]!;
      if (!node.deleted) {
        if (v === index) {
          this.hint = { arrayIndex: i, visibleBefore: v };
          return node;
        }
        v++;
      }
      i++;
    }
    throw new RangeError(`index ${index} out of range`);
  }

  private checkIndex(index: number, allowEnd: boolean): void {
    if (!Number.isInteger(index) || index < 0) throw new RangeError(`bad index ${index}`);
    const visible = this.visibleCount;
    const max = allowEnd ? visible : visible - 1;
    if (index > max) throw new RangeError(`index ${index} out of range (length ${visible})`);
  }

  /** For tests and debugging: every node including tombstones. */
  debugNodes(): ReadonlyArray<Readonly<Node>> {
    return this.nodes;
  }
}

function sameId(a: Id, b: Id): boolean {
  return a.counter === b.counter && a.site === b.site;
}

export type { Op };
