import { RGA, idKey, type Id, type Op } from "@collab/crdt";
import type { Role, ServerMessage } from "@collab/protocol";
import type { DocStore, StoredBatch } from "./store/types.js";
import type { User } from "./access.js";

/** One open WebSocket connection, as a room sees it. */
export interface Conn {
  readonly clientId: string;
  readonly site: string;
  readonly user: User;
  readonly role: Role;
  readonly color: string;
  presence: { anchor: Id | null; head: Id | null } | null;
  send(msg: ServerMessage): void;
  close(code: number, reason: string): void;
}

export class SubmitError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

/**
 * A Room is one open document: the server's own CRDT replica, its op log
 * since the last snapshot, and the people connected to it.
 *
 * All changes go through `serial()`, a promise chain, so batches are handled
 * strictly one at a time, in the order they arrived. That's what makes
 * sequence numbers gap-free and gives every client the same order of events.
 */
export class Room {
  readonly rga = new RGA("server");
  private seq = 0;
  private snapshotSeq = 0;
  private batches: StoredBatch[] = [];
  private opsSinceSnapshot = 0;
  private readonly conns = new Map<string, Conn>();
  private chain: Promise<unknown> = Promise.resolve();

  private constructor(
    readonly docId: string,
    private readonly store: DocStore,
    private readonly snapshotEvery: number,
    private readonly maxDocNodes: number,
  ) {}

  /** Rebuild a room from storage: latest snapshot, then the log after it. */
  static async load(docId: string, store: DocStore, snapshotEvery: number, maxDocNodes = 200_000): Promise<Room> {
    const room = new Room(docId, store, snapshotEvery, maxDocNodes);
    const loaded = await store.loadDoc(docId);
    if (loaded.snapshot) {
      room.rga.applyRemote(loaded.snapshot.ops);
      room.seq = room.snapshotSeq = loaded.snapshot.uptoSeq;
    }
    for (const b of loaded.batches) {
      room.rga.applyRemote(b.ops);
      room.seq = b.seq;
      room.opsSinceSnapshot += b.ops.length;
    }
    room.batches = loaded.batches;
    return room;
  }

  get size(): number {
    return this.conns.size;
  }
  get latestSeq(): number {
    return this.seq;
  }
  get text(): string {
    return this.rga.toString();
  }

  /** Run `fn` after everything queued before it has finished. */
  private serial<T>(fn: () => Promise<T> | T): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => undefined);
    return next;
  }

  /** Add a connection and send it what it's missing. */
  join(conn: Conn, lastSeq: number): Promise<void> {
    return this.serial(() => {
      this.conns.set(conn.clientId, conn);
      const canResume = lastSeq > 0 && lastSeq >= this.snapshotSeq && lastSeq <= this.seq;
      conn.send({
        t: "sync",
        seq: this.seq,
        snapshot: canResume ? null : this.rga.toOps(),
        batches: canResume ? this.batches.filter((b) => b.seq > lastSeq) : [],
        clientId: conn.clientId,
        role: conn.role,
      });
      this.broadcastPeers();
      for (const other of this.conns.values()) {
        if (other !== conn && other.presence) {
          conn.send({ t: "presence", clientId: other.clientId, ...other.presence });
        }
      }
    });
  }

  /** Remove a connection. Snapshot the document when the last person leaves. */
  leave(conn: Conn): Promise<void> {
    return this.serial(async () => {
      this.conns.delete(conn.clientId);
      this.broadcastPeers();
      if (this.conns.size === 0 && this.opsSinceSnapshot > 0) await this.snapshot();
    });
  }

  /**
   * Accept a batch of edits from a client:
   * check permissions and validity, drop ops we already have, save to the
   * op log, apply to our replica, forward to everyone else, acknowledge.
   * Saving happens BEFORE forwarding: an ack means "this is durable".
   */
  submit(conn: Conn, batchId: string, ops: Op[]): Promise<void> {
    return this.serial(async () => {
      if (conn.role === "viewer") throw new SubmitError("read_only", "viewers cannot edit");
      for (const op of ops) {
        if (op.type === "insert" && op.id.site !== conn.site) {
          throw new SubmitError("bad_site", "inserts must use your own site id");
        }
      }
      const fresh = ops.filter((op) => !this.rga.has(op));
      // The server has every accepted op, so a legitimate op's dependency is
      // either already here or earlier in this same batch. Anything else is
      // rejected rather than parked forever.
      const inBatch = new Set<string>();
      for (const op of fresh) {
        const dep = op.type === "insert" ? op.after : op.id;
        if (dep !== null && !this.rga.hasId(dep) && !inBatch.has(idKey(dep))) {
          throw new SubmitError("unknown_dependency", "op refers to a character the server has never seen");
        }
        if (op.type === "insert") inBatch.add(idKey(op.id));
      }
      // Every character ever typed stays as a node (tombstones included), and
      // our simple array makes edits O(n), so cap the size. See PERFORMANCE.md.
      const inserts = fresh.filter((op) => op.type === "insert").length;
      if (this.rga.debugNodes().length + inserts > this.maxDocNodes) {
        throw new SubmitError("doc_too_large", "this document has reached its size limit");
      }
      if (fresh.length === 0) {
        conn.send({ t: "ack", batchId, seq: this.seq }); // a resend; nothing new
        return;
      }
      const seq = this.seq + 1;
      await this.store.appendBatch(this.docId, seq, fresh, conn.site);
      this.seq = seq;
      this.rga.applyRemote(fresh);
      this.batches.push({ seq, ops: fresh });
      this.opsSinceSnapshot += fresh.length;
      for (const other of this.conns.values()) {
        if (other !== conn) other.send({ t: "ops", seq, ops: fresh });
      }
      conn.send({ t: "ack", batchId, seq });
      if (this.opsSinceSnapshot >= this.snapshotEvery) await this.snapshot();
    });
  }

  /** Forward a cursor update to everyone else. Not stored in the database. */
  presence(conn: Conn, anchor: Id | null, head: Id | null): void {
    conn.presence = { anchor, head };
    for (const other of this.conns.values()) {
      if (other !== conn) other.send({ t: "presence", clientId: conn.clientId, anchor, head });
    }
  }

  /** Close connections matching `which` (e.g. a user whose access was removed). */
  disconnect(which: (c: Conn) => boolean, code: number, reason: string): void {
    for (const c of this.conns.values()) if (which(c)) c.close(code, reason);
  }

  /** Wait until every queued job has finished (used before unloading). */
  idle(): Promise<void> {
    return this.serial(() => undefined);
  }

  private async snapshot(): Promise<void> {
    await this.store.saveSnapshot(this.docId, this.seq, this.rga.toOps());
    this.snapshotSeq = this.seq;
    this.batches = [];
    this.opsSinceSnapshot = 0;
  }

  private broadcastPeers(): void {
    const peers = [...this.conns.values()].map((c) => ({ clientId: c.clientId, name: c.user.name, color: c.color }));
    for (const c of this.conns.values()) c.send({ t: "peers", peers });
  }
}

/**
 * Keeps at most one Room per document in memory. Loads on first join,
 * unloads after the last person leaves (once its snapshot is saved).
 */
export class RoomManager {
  private readonly rooms = new Map<string, Promise<Room>>();

  constructor(
    private readonly store: DocStore,
    private readonly snapshotEvery = 500,
    private readonly maxDocNodes = 200_000,
  ) {}

  get(docId: string): Promise<Room> {
    let room = this.rooms.get(docId);
    if (!room) {
      room = Room.load(docId, this.store, this.snapshotEvery, this.maxDocNodes);
      this.rooms.set(docId, room);
      room.catch(() => this.rooms.delete(docId));
    }
    return room;
  }

  /** Called after a connection leaves; drops the room if nobody's left. */
  async release(room: Room): Promise<void> {
    await room.idle();
    if (room.size === 0 && (await this.rooms.get(room.docId)) === room) this.rooms.delete(room.docId);
  }

  /** Disconnect matching connections in a document's room, if it's open. */
  async disconnect(docId: string, which: (c: Conn) => boolean, code: number, reason: string): Promise<void> {
    const room = this.rooms.get(docId);
    if (room) (await room).disconnect(which, code, reason);
  }

  get openRooms(): number {
    return this.rooms.size;
  }
}
