import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { RGA } from "@collab/crdt";
import type { CollabClient } from "@collab/client";
import { client, settle, testServer, until } from "./helpers.js";
import type { RunningServer } from "../src/server.js";
import { MemoryDocStore } from "../src/store/memory.js";

let server: RunningServer;
const clients: CollabClient[] = [];
afterEach(async () => {
  for (const c of clients.splice(0)) c.destroy();
  await server?.close();
});
const open = (docId: string, o: Parameters<typeof client>[2] = {}) => {
  const c = client(server, docId, o);
  clients.push(c);
  return c;
};

/** Raw socket for protocol-level tests. */
async function raw(url: string) {
  const ws = new WebSocket(url);
  const inbox: any[] = [];
  ws.on("message", (d) => inbox.push(JSON.parse(d.toString())));
  await new Promise((r) => ws.on("open", r));
  return { ws, inbox, send: (m: unknown) => ws.send(JSON.stringify(m)) };
}

describe("real-time sync through the server", () => {
  it("two clients see each other's edits", async () => {
    ({ server } = await testServer());
    const a = open("doc");
    const b = open("doc");
    await settle([a, b]);
    a.insert(0, "hello");
    await settle([a, b]);
    b.insert(5, " world");
    await settle([a, b]);
    expect(a.text).toBe("hello world");
    expect(b.text).toBe("hello world");
  });

  it("concurrent typing from three clients converges", async () => {
    ({ server } = await testServer());
    const cs = [open("doc"), open("doc"), open("doc")];
    await settle(cs);
    for (let round = 0; round < 20; round++) {
      cs.forEach((c, i) => {
        const len = c.text.length;
        if (len > 3 && round % 4 === 3) c.delete(round % len, 1);
        else c.insert(len === 0 ? 0 : (round * 7 + i) % (len + 1), String.fromCharCode(97 + i));
      });
    }
    await settle(cs);
    expect(cs[1]!.text).toBe(cs[0]!.text);
    expect(cs[2]!.text).toBe(cs[0]!.text);
    expect(cs[0]!.text.length).toBeGreaterThan(10);
  });

  it("documents are isolated from each other", async () => {
    ({ server } = await testServer());
    const a = open("doc-a");
    const b = open("doc-b");
    await settle([a]);
    await settle([b]);
    a.insert(0, "only in A");
    await settle([a]);
    await new Promise((r) => setTimeout(r, 50));
    expect(b.text).toBe("");
  });

  it("a late joiner gets the full document", async () => {
    ({ server } = await testServer());
    const a = open("doc");
    await settle([a]);
    a.insert(0, "already here");
    await settle([a]);
    const late = open("doc");
    await settle([a, late]);
    expect(late.text).toBe("already here");
  });

  it("edits made while offline sync after reconnecting", async () => {
    ({ server } = await testServer());
    const a = open("doc");
    const b = open("doc");
    await settle([a, b]);
    a.insert(0, "base ");
    await settle([a, b]);
    a.dropConnection();
    await until(() => a.status === "offline", 1000, "offline");
    a.insert(5, "offline-edit "); // typed while disconnected
    b.insert(0, ">> "); // someone else keeps typing meanwhile
    await settle([a, b]);
    expect(a.text).toBe(b.text);
    expect(a.text).toContain("offline-edit");
    expect(a.text).toContain(">> ");
  });

  it("a reconnecting client is sent only the batches it missed", async () => {
    ({ server } = await testServer());
    const a = open("doc");
    await settle([a]);
    a.insert(0, "abc");
    await settle([a]);
    const r = await raw(server.wsUrl);
    r.send({ t: "hello", docId: "doc", site: "rawsite", lastSeq: 1 });
    await until(() => r.inbox.some((m) => m.t === "sync"));
    const sync = r.inbox.find((m) => m.t === "sync");
    expect(sync.snapshot).toBeNull();
    expect(sync.seq).toBe(1);
    expect(sync.batches).toEqual([]);
    r.ws.close();
  });

  it("acknowledges a resent batch without saving it twice", async () => {
    const store = new MemoryDocStore();
    ({ server } = await testServer({ store }));
    const r = await raw(server.wsUrl);
    r.send({ t: "hello", docId: "doc", site: "s1", lastSeq: 0 });
    const ops = new RGA("s1").insert(0, "hi");
    r.send({ t: "ops", batchId: "b1", ops });
    r.send({ t: "ops", batchId: "b1", ops });
    await until(() => r.inbox.filter((m) => m.t === "ack").length === 2);
    const acks = r.inbox.filter((m) => m.t === "ack");
    expect(acks.map((a) => a.seq)).toEqual([1, 1]);
    expect(store.batchCount("doc")).toBe(1);
    r.ws.close();
  });

  it("rejects inserts that claim another client's site id", async () => {
    ({ server } = await testServer());
    const r = await raw(server.wsUrl);
    r.send({ t: "hello", docId: "doc", site: "me", lastSeq: 0 });
    r.send({ t: "ops", batchId: "b1", ops: new RGA("someone-else").insert(0, "x") });
    await until(() => r.inbox.some((m) => m.t === "error"));
    expect(r.inbox.find((m) => m.t === "error").code).toBe("bad_site");
    r.ws.close();
  });

  it("rejects ops that depend on characters the server never saw", async () => {
    ({ server } = await testServer());
    const r = await raw(server.wsUrl);
    r.send({ t: "hello", docId: "doc", site: "me", lastSeq: 0 });
    const ops = new RGA("me").insert(0, "xy");
    r.send({ t: "ops", batchId: "b1", ops: [ops[1]] }); // "y" without "x"
    await until(() => r.inbox.some((m) => m.t === "error"));
    expect(r.inbox.find((m) => m.t === "error").code).toBe("unknown_dependency");
    r.ws.close();
  });

  it("answers malformed messages with an error and keeps the connection", async () => {
    ({ server } = await testServer());
    const r = await raw(server.wsUrl);
    r.ws.send("not json");
    r.send({ t: "ops", batchId: "b", ops: [] });
    await until(() => r.inbox.filter((m) => m.t === "error").length === 2);
    expect(r.ws.readyState).toBe(WebSocket.OPEN);
    r.ws.close();
  });

  it("requires hello before anything else", async () => {
    ({ server } = await testServer());
    const r = await raw(server.wsUrl);
    r.send({ t: "presence", anchor: null, head: null });
    await until(() => r.inbox.some((m) => m.t === "error"));
    expect(r.inbox[0].message).toMatch(/hello/);
    r.ws.close();
  });

  it("tells everyone who is in the document", async () => {
    ({ server } = await testServer());
    const seen: string[][] = [];
    const a = open("doc", { name: "Asha" });
    await settle([a]);
    const b = open("doc", { name: "Bilal" });
    await settle([a, b]);
    await until(() => {
      const names = (a as any).peers ? [...(a as any).peers.values()].map((p: any) => p.name) : [];
      seen.push(names);
      return names.length === 2;
    });
    expect(seen.at(-1)!.sort()).toEqual(["Asha", "Bilal"]);
    b.destroy();
    await until(() => [...(a as any).peers.values()].length === 1);
  });

  it("snapshots after N ops and compacts the log", async () => {
    const store = new MemoryDocStore();
    ({ server } = await testServer({ store, snapshotEvery: 10 }));
    const a = open("doc");
    await settle([a]);
    for (let i = 0; i < 25; i++) {
      a.insert(a.text.length, "x");
      a.flush();
    }
    await settle([a]);
    expect(store.batchCount("doc")).toBeLessThan(10);
    const late = open("doc");
    await settle([a, late]);
    expect(late.text).toBe("x".repeat(25));
  });

  it("rebuilds the document from storage after the room is unloaded", async () => {
    const store = new MemoryDocStore();
    ({ server } = await testServer({ store }));
    const a = open("doc");
    await settle([a]);
    a.insert(0, "persist me");
    await settle([a]);
    a.destroy();
    await until(() => server.rooms.openRooms === 0, 2000, "room unloaded");
    const b = open("doc");
    await settle([b]);
    expect(b.text).toBe("persist me");
  });
});

describe("presence", () => {
  it("shows another user's cursor at the right place, even after edits before it", async () => {
    ({ server } = await testServer());
    const a = open("doc", { name: "Asha" });
    const b = open("doc", { name: "Bilal" });
    await settle([a, b]);
    a.insert(0, "world");
    await settle([a, b]);
    b.setSelection(5, 5); // Bilal's cursor at the end of "world"
    await until(() => a.peerCursors().some((p) => p.peer.name === "Bilal" && p.head === 5), 2000, "cursor seen");
    a.insert(0, "hello ");
    await settle([a, b]);
    const bilal = a.peerCursors().find((p) => p.peer.name === "Bilal")!;
    expect(bilal.head).toBe(11); // moved with the text
  });

  it("a newcomer sees cursors of people already in the document", async () => {
    ({ server } = await testServer());
    const a = open("doc", { name: "Asha" });
    await settle([a]);
    a.insert(0, "abc");
    await settle([a]);
    a.setSelection(1, 3);
    await new Promise((r) => setTimeout(r, 100));
    const b = open("doc", { name: "Bilal" });
    await settle([a, b]);
    await until(() => b.peerCursors().some((p) => p.peer.name === "Asha" && p.anchor === 1 && p.head === 3), 2000, "existing cursor");
  });

  it("removes a cursor when its owner leaves", async () => {
    ({ server } = await testServer());
    const a = open("doc", { name: "Asha" });
    const b = open("doc", { name: "Bilal" });
    await settle([a, b]);
    b.setSelection(0, 0);
    await until(() => a.peerCursors().length === 1);
    b.destroy();
    await until(() => a.peerCursors().length === 0, 2000, "cursor removed");
  });
});

describe("limits", () => {
  it("rate-limits a connection that floods messages, then closes it", async () => {
    ({ server } = await testServer({ rateLimit: { burst: 5, perSecond: 1 } }));
    const r = await raw(server.wsUrl);
    const closed = new Promise<number>((res) => r.ws.on("close", (c) => res(c)));
    for (let i = 0; i < 80; i++) r.send({ t: "presence", anchor: null, head: null });
    expect(await closed).toBe(4429);
    expect(r.inbox.some((m) => m.t === "error" && m.code === "rate_limited")).toBe(true);
  });

  it("normal fast typing is not rate-limited (batching keeps message counts low)", async () => {
    ({ server } = await testServer());
    const a = open("doc");
    await settle([a]);
    const errors: string[] = [];
    (a as any).opts.onError = (code: string) => errors.push(code);
    for (let i = 0; i < 300; i++) a.insert(a.text.length, "x");
    await settle([a]);
    expect(errors).toEqual([]);
    expect(a.text).toHaveLength(300);
  });

  it("refuses edits past the document size limit", async () => {
    ({ server } = await testServer({ maxDocNodes: 50 }));
    const r = await raw(server.wsUrl);
    r.send({ t: "hello", docId: "doc", site: "s", lastSeq: 0 });
    r.send({ t: "ops", batchId: "b1", ops: new RGA("s").insert(0, "y".repeat(51)) });
    await until(() => r.inbox.some((m) => m.t === "error"));
    expect(r.inbox.find((m) => m.t === "error").code).toBe("doc_too_large");
    r.ws.close();
  });

  it("rejects messages bigger than the size limit", async () => {
    ({ server } = await testServer());
    const r = await raw(server.wsUrl);
    const closed = new Promise<number>((res) => r.ws.on("close", (c) => res(c)));
    r.ws.send("x".repeat(600 * 1024));
    expect(await closed).toBe(1009); // "message too big"
  });
});
