import { describe, expect, it, vi } from "vitest";
import { RGA } from "@collab/crdt";
import { CollabClient, type SocketLike } from "../src/index.js";

/** A fake socket we drive by hand: lets us test the client with no server. */
class FakeSocket implements SocketLike {
  readyState = 0;
  sent: any[] = [];
  onopen: ((ev: unknown) => void) | null = null;
  onclose: ((ev: { code: number; reason?: string }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close(code = 1000) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  sentOfType(t: string) {
    return this.sent.filter((m) => m.t === t);
  }
}

function setup(role = "editor") {
  const sockets: FakeSocket[] = [];
  const remote = vi.fn();
  const statuses: string[] = [];
  const client = new CollabClient({
    docId: "doc1",
    site: "me",
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    onRemoteChange: remote,
    onStatus: (s) => statuses.push(s),
    flushDelayMs: 0,
    minBackoffMs: 1,
    maxBackoffMs: 2,
  });
  client.connect();
  const sync = (seq = 0, snapshot: unknown[] | null = [], batches: unknown[] = []) =>
    sockets.at(-1)!.receive({ t: "sync", seq, snapshot, batches, clientId: "c-me", role });
  return { client, sockets, remote, statuses, sync };
}

describe("CollabClient", () => {
  it("says hello with its site and lastSeq on open", () => {
    const { sockets } = setup();
    sockets[0]!.open();
    expect(sockets[0]!.sent[0]).toEqual({ t: "hello", docId: "doc1", site: "me", lastSeq: 0 });
  });

  it("applies the snapshot from sync and reports changes", () => {
    const { client, sockets, remote, sync } = setup();
    sockets[0]!.open();
    const other = new RGA("other");
    other.insert(0, "hi");
    sync(4, other.toOps());
    expect(client.text).toBe("hi");
    expect(client.status).toBe("connected");
    expect(remote).toHaveBeenCalledTimes(1);
  });

  it("batches local edits and keeps them until acknowledged", () => {
    const { client, sockets, sync } = setup();
    sockets[0]!.open();
    sync();
    client.insert(0, "abc");
    client.flush();
    const batches = sockets[0]!.sentOfType("ops");
    expect(batches).toHaveLength(1);
    expect(batches[0].ops).toHaveLength(3);
    expect(client.unconfirmedOps).toBe(3);
    sockets[0]!.receive({ t: "ack", batchId: batches[0].batchId, seq: 1 });
    expect(client.unconfirmedOps).toBe(0);
  });

  it("splits a large paste into several batches", () => {
    const { client, sockets, sync } = setup();
    sockets[0]!.open();
    sync();
    client.insert(0, "x".repeat(1200));
    client.flush();
    const sizes = sockets[0]!.sentOfType("ops").map((b) => b.ops.length);
    expect(sizes).toEqual([500, 500, 200]);
  });

  it("keeps editing offline and resends unconfirmed batches after reconnecting", async () => {
    const { client, sockets, sync } = setup();
    sockets[0]!.open();
    sync();
    client.insert(0, "a");
    client.flush(); // sent, but never acknowledged
    sockets[0]!.close(4000); // network drops
    expect(client.status).toBe("offline");
    client.insert(1, "b"); // typing while offline
    client.flush();
    await new Promise((r) => setTimeout(r, 20)); // backoff timer reconnects
    expect(sockets).toHaveLength(2);
    sockets[1]!.open();
    expect(sockets[1]!.sent[0]).toMatchObject({ t: "hello", lastSeq: 0 });
    sync(0, null, []);
    const resent = sockets[1]!.sentOfType("ops").flatMap((b) => b.ops.map((o: any) => o.value));
    expect(resent).toEqual(["a", "b"]);
    expect(client.text).toBe("ab");
  });

  it("asks only for what it missed when reconnecting", async () => {
    const { client, sockets, sync } = setup();
    sockets[0]!.open();
    sync(7, []);
    sockets[0]!.receive({ t: "ops", seq: 8, ops: [{ type: "insert", id: { counter: 1, site: "o" }, after: null, value: "z" }] });
    sockets[0]!.close(4000);
    await new Promise((r) => setTimeout(r, 20));
    sockets[1]!.open();
    expect(sockets[1]!.sent[0]).toMatchObject({ t: "hello", lastSeq: 8 });
    expect(client.text).toBe("z");
  });

  it("does not reconnect after an auth or access error", async () => {
    const { sockets } = setup();
    sockets[0]!.open();
    sockets[0]!.close(4403);
    await new Promise((r) => setTimeout(r, 20));
    expect(sockets).toHaveLength(1);
  });

  it("refuses local edits when the user is a viewer", () => {
    const { client, sockets, sync } = setup("viewer");
    sockets[0]!.open();
    sync();
    expect(() => client.insert(0, "x")).toThrow(/viewer/);
  });

  it("tracks peers' cursors as indexes that follow the text", () => {
    const { client, sockets, sync } = setup();
    sockets[0]!.open();
    const other = new RGA("other");
    const ops = other.insert(0, "world");
    sync(1, other.toOps());
    sockets[0]!.receive({ t: "peers", peers: [{ clientId: "c-me", name: "Me", color: "#000" }, { clientId: "c2", name: "Bo", color: "#f00" }] });
    sockets[0]!.receive({ t: "presence", clientId: "c2", anchor: ops[4]!.id, head: ops[4]!.id });
    expect(client.peerCursors()[0]).toMatchObject({ anchor: 5, head: 5 });
    client.insert(0, "hello ");
    expect(client.peerCursors()[0]).toMatchObject({ anchor: 11, head: 11 });
  });
});

describe("presence throttling", () => {
  it("sends at most one cursor update per interval, always the latest", async () => {
    const sockets: FakeSocket[] = [];
    const client = new CollabClient({
      docId: "d",
      site: "me",
      createSocket: () => {
        const s = new FakeSocket();
        sockets.push(s);
        return s;
      },
      presenceIntervalMs: 40,
    });
    client.connect();
    sockets[0]!.open();
    const other = new RGA("o");
    other.insert(0, "abcdefghij");
    sockets[0]!.receive({ t: "sync", seq: 1, snapshot: other.toOps(), batches: [], clientId: "c", role: "editor" });
    const before = sockets[0]!.sentOfType("presence").length; // one forced update on sync
    for (let i = 0; i <= 10; i++) client.setSelection(i, i);
    await new Promise((r) => setTimeout(r, 60));
    const sent = sockets[0]!.sentOfType("presence").slice(before);
    expect(sent.length).toBe(1);
    expect(sent[0].head).toEqual(client.doc.idBefore(10));
    client.setSelection(10, 10); // unchanged: nothing sent
    await new Promise((r) => setTimeout(r, 60));
    expect(sockets[0]!.sentOfType("presence").slice(before)).toHaveLength(1);
    client.destroy();
  });

  it("retryNow reconnects without waiting for the backoff", () => {
    const sockets: FakeSocket[] = [];
    const client = new CollabClient({
      docId: "d",
      createSocket: () => {
        const s = new FakeSocket();
        sockets.push(s);
        return s;
      },
      minBackoffMs: 60_000,
      maxBackoffMs: 60_000,
    });
    client.connect();
    sockets[0]!.close(4000);
    expect(sockets).toHaveLength(1);
    client.retryNow();
    expect(sockets).toHaveLength(2);
    client.destroy();
  });
});
