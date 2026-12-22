/**
 * CollabClient: the browser-side half of the sync protocol, with no UI.
 *
 * It owns the local CRDT replica and the WebSocket, and handles:
 * - batching local edits (one message per ~30 ms instead of per keystroke)
 * - keeping every sent batch until the server acknowledges it
 * - reconnecting with exponential backoff, then catching up and resending
 * - presence (cursors) of other users
 *
 * It's framework-free, so the same code runs in the browser and in Node tests.
 */
import { RGA, type Id, type Op, type TextChange } from "@collab/crdt";
import {
  LIMITS,
  parseServerMessage,
  type ClientMessage,
  type Peer,
  type Role,
  type ServerMessage,
} from "@collab/protocol";

/** The subset of the WebSocket API we use (browser WebSocket and `ws` both fit). */
export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onclose: ((ev: { code: number; reason?: string }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
}

export type Status = "connecting" | "connected" | "offline";

export interface RemotePeer extends Peer {
  anchor: Id | null;
  head: Id | null;
}

export interface CollabClientOptions {
  docId: string;
  /** Creates the socket. Lets tests pass `ws` and the browser pass `WebSocket`. */
  createSocket: () => SocketLike;
  site?: string;
  /** Called with remote text changes to apply to the editor. */
  onRemoteChange?: (changes: TextChange[]) => void;
  onStatus?: (status: Status) => void;
  onPeers?: (peers: RemotePeer[]) => void;
  onRole?: (role: Role) => void;
  onError?: (code: string, message: string) => void;
  /** Batching delay for local edits (ms). */
  flushDelayMs?: number;
  /** Reconnect backoff bounds (ms). */
  minBackoffMs?: number;
  maxBackoffMs?: number;
  /** Minimum gap between cursor updates sent to the server (ms). */
  presenceIntervalMs?: number;
}

const OPEN = 1;

export class CollabClient {
  readonly doc: RGA;
  private readonly opts: CollabClientOptions;
  private socket: SocketLike | null = null;
  private _status: Status = "offline";
  private _role: Role | null = null;
  private _clientId: string | null = null;
  /** Highest server sequence number we have applied. */
  private lastSeq = 0;
  /** Local ops not yet put into a batch. */
  private outbox: Op[] = [];
  /** Batches sent (or waiting to be sent) and not yet acknowledged, in order. */
  private readonly unacked = new Map<string, Op[]>();
  private batchCounter = 0;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private attempts = 0;
  private destroyed = false;
  private synced = false;
  private readonly peers = new Map<string, RemotePeer>();
  private mySelection: { anchor: Id | null; head: Id | null } = { anchor: null, head: null };
  private lastSentSelection = "";
  private presenceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastPresenceAt = 0;

  constructor(opts: CollabClientOptions) {
    this.opts = opts;
    this.doc = new RGA(opts.site);
  }

  get status(): Status {
    return this._status;
  }
  get role(): Role | null {
    return this._role;
  }
  get clientId(): string | null {
    return this._clientId;
  }
  /** Number of local ops the server hasn't confirmed yet. */
  get unconfirmedOps(): number {
    let n = this.outbox.length;
    for (const ops of this.unacked.values()) n += ops.length;
    return n;
  }
  get text(): string {
    return this.doc.toString();
  }

  // ---------------------------------------------------------------------------
  // Connection lifecycle
  // ---------------------------------------------------------------------------

  connect(): void {
    if (this.destroyed || this.socket) return;
    this.setStatus("connecting");
    const socket = this.opts.createSocket();
    this.socket = socket;
    this.synced = false;
    socket.onopen = () => {
      this.send({ t: "hello", docId: this.opts.docId, site: this.doc.site, lastSeq: this.lastSeq });
    };
    socket.onmessage = (ev) => {
      if (typeof ev.data !== "string") return;
      const msg = parseServerMessage(ev.data);
      if (msg) this.handle(msg);
    };
    socket.onerror = () => {
      /* onclose follows and handles reconnecting */
    };
    socket.onclose = (ev) => {
      this.socket = null;
      this.synced = false;
      this.peers.clear();
      this.opts.onPeers?.([]);
      this.setStatus("offline");
      // 4401/4403/4404: not logged in / no access / no such document. Retrying won't help.
      if (ev.code >= 4400 && ev.code < 4500) {
        this.opts.onError?.(String(ev.code), ev.reason ?? "connection refused");
        return;
      }
      this.scheduleReconnect();
    };
  }

  /** Skip the backoff wait and try to reconnect now (a "Retry" button). */
  retryNow(): void {
    if (this.destroyed || this.socket) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.attempts = 0;
    this.connect();
  }

  /** Close for good (e.g. leaving the page). */
  destroy(): void {
    this.destroyed = true;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    if (this.presenceTimer) clearTimeout(this.presenceTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.socket?.close(1000, "bye");
    this.socket = null;
  }

  /** Drop the connection without destroying (used by tests to simulate a network cut). */
  dropConnection(): void {
    this.socket?.close(4000, "dropped");
  }

  private scheduleReconnect(): void {
    if (this.destroyed || this.reconnectTimer) return;
    const min = this.opts.minBackoffMs ?? 500;
    const max = this.opts.maxBackoffMs ?? 10_000;
    // Exponential backoff with jitter: avoids every client hammering the
    // server at the same instant after it restarts.
    const delay = Math.min(max, min * 2 ** this.attempts) * (0.5 + Math.random() / 2);
    this.attempts++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private setStatus(status: Status): void {
    if (this._status === status) return;
    this._status = status;
    this.opts.onStatus?.(status);
  }

  // ---------------------------------------------------------------------------
  // Local edits (called by the editor)
  // ---------------------------------------------------------------------------

  insert(index: number, text: string): void {
    if (text.length === 0) return;
    this.queue(this.doc.insert(index, text));
  }

  delete(index: number, length: number): void {
    if (length === 0) return;
    this.queue(this.doc.delete(index, length));
  }

  /**
   * Tell others where my cursor is (indexes are converted to CRDT anchors).
   * Throttled: arrow-key repeat or fast typing can move the cursor dozens of
   * times a second; others only need the latest position, a few times a second.
   */
  setSelection(anchorIndex: number, headIndex: number): void {
    this.mySelection = { anchor: this.doc.idBefore(anchorIndex), head: this.doc.idBefore(headIndex) };
    this.schedulePresence();
  }

  private schedulePresence(): void {
    if (this.presenceTimer || !this.synced) return;
    const interval = this.opts.presenceIntervalMs ?? 50;
    const wait = Math.max(0, this.lastPresenceAt + interval - Date.now());
    this.presenceTimer = setTimeout(() => {
      this.presenceTimer = null;
      this.sendPresence();
    }, wait);
  }

  private sendPresence(force = false): void {
    const key = JSON.stringify(this.mySelection);
    if (!force && key === this.lastSentSelection) return; // nothing changed
    this.lastSentSelection = key;
    this.lastPresenceAt = Date.now();
    this.send({ t: "presence", ...this.mySelection });
  }

  /** Current peers with their cursors as indexes in the current text. */
  peerCursors(): Array<{ peer: RemotePeer; anchor: number; head: number }> {
    const out: Array<{ peer: RemotePeer; anchor: number; head: number }> = [];
    for (const peer of this.peers.values()) {
      if (peer.clientId === this._clientId) continue;
      out.push({ peer, anchor: this.doc.indexAfter(peer.anchor), head: this.doc.indexAfter(peer.head) });
    }
    return out;
  }

  private queue(ops: Op[]): void {
    if (this._role === "viewer") throw new Error("read-only: you are a viewer of this document");
    this.outbox.push(...ops);
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => this.flush(), this.opts.flushDelayMs ?? 30);
    }
  }

  /** Turn the outbox into batches (at most maxOpsPerBatch each) and send them. */
  flush(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    while (this.outbox.length > 0) {
      const ops = this.outbox.splice(0, LIMITS.maxOpsPerBatch);
      const batchId = `${this.doc.site}-${++this.batchCounter}`;
      this.unacked.set(batchId, ops);
      if (this.synced) this.send({ t: "ops", batchId, ops });
      // If not synced, the batch is sent after the next successful sync.
    }
  }

  // ---------------------------------------------------------------------------
  // Server messages
  // ---------------------------------------------------------------------------

  private handle(msg: ServerMessage): void {
    switch (msg.t) {
      case "sync": {
        this._clientId = msg.clientId;
        this._role = msg.role;
        this.opts.onRole?.(msg.role);
        const changes: TextChange[] = [];
        if (msg.snapshot) changes.push(...this.doc.applyRemote(msg.snapshot));
        for (const b of msg.batches) changes.push(...this.doc.applyRemote(b.ops));
        this.lastSeq = msg.seq;
        if (changes.length) this.opts.onRemoteChange?.(changes);
        this.synced = true;
        this.attempts = 0;
        this.setStatus("connected");
        // Resend everything the server hasn't confirmed. Safe even if it did
        // receive some of it: the server ignores ops it already has.
        for (const [batchId, ops] of this.unacked) this.send({ t: "ops", batchId, ops });
        this.flush();
        this.sendPresence(true);
        break;
      }
      case "ops": {
        const changes = this.doc.applyRemote(msg.ops);
        this.lastSeq = Math.max(this.lastSeq, msg.seq);
        if (changes.length) this.opts.onRemoteChange?.(changes);
        break;
      }
      case "ack": {
        this.unacked.delete(msg.batchId);
        this.lastSeq = Math.max(this.lastSeq, msg.seq);
        break;
      }
      case "peers": {
        const next = new Map<string, RemotePeer>();
        for (const p of msg.peers) {
          const old = this.peers.get(p.clientId);
          next.set(p.clientId, { ...p, anchor: old?.anchor ?? null, head: old?.head ?? null });
        }
        this.peers.clear();
        for (const [k, v] of next) this.peers.set(k, v);
        this.emitPeers();
        break;
      }
      case "presence": {
        const peer = this.peers.get(msg.clientId);
        if (peer) {
          peer.anchor = msg.anchor;
          peer.head = msg.head;
          this.emitPeers();
        }
        break;
      }
      case "error": {
        this.opts.onError?.(msg.code, msg.message);
        break;
      }
    }
  }

  private emitPeers(): void {
    this.opts.onPeers?.([...this.peers.values()]);
  }

  private send(msg: ClientMessage): void {
    if (this.socket && this.socket.readyState === OPEN) this.socket.send(JSON.stringify(msg));
  }
}
