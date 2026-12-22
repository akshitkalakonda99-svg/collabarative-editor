import WebSocket from "ws";
import { CollabClient, type SocketLike } from "@collab/client";
import { OpenAccess, type Access } from "../src/access.js";
import { startServer, type RunningServer } from "../src/server.js";
import { MemoryDocStore } from "../src/store/memory.js";
import type { DocStore } from "../src/store/types.js";

export async function testServer(
  opts: { store?: DocStore; access?: Access; snapshotEvery?: number; maxDocNodes?: number; rateLimit?: { burst: number; perSecond: number } } = {},
) {
  const store = opts.store ?? new MemoryDocStore();
  const server = await startServer({
    port: 0,
    store,
    access: opts.access ?? new OpenAccess(),
    snapshotEvery: opts.snapshotEvery ?? 500,
    ...(opts.maxDocNodes ? { maxDocNodes: opts.maxDocNodes } : {}),
    ...(opts.rateLimit ? { rateLimit: opts.rateLimit } : {}),
  });
  return { server, store };
}

/** A real CollabClient talking to the test server over a real WebSocket. */
export function client(server: RunningServer, docId: string, opts: { site?: string; name?: string; headers?: Record<string, string> } = {}) {
  const c = new CollabClient({
    docId,
    ...(opts.site ? { site: opts.site } : {}),
    createSocket: () =>
      new WebSocket(`${server.wsUrl}?name=${encodeURIComponent(opts.name ?? "t")}`, {
        headers: opts.headers ?? {},
      }) as unknown as SocketLike,
    flushDelayMs: 5,
    minBackoffMs: 10,
    maxBackoffMs: 50,
  });
  c.connect();
  return c;
}

/** Wait until `check` is true (polling), or fail after `ms`. */
export async function until(check: () => boolean, ms = 3000, what = "condition"): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** Wait until all clients are connected and every edit is confirmed and seen. */
export async function settle(clients: CollabClient[], ms = 3000): Promise<void> {
  await until(() => clients.every((c) => c.status === "connected"), ms, "connected");
  await until(() => clients.every((c) => c.unconfirmedOps === 0), ms, "all edits confirmed");
  await until(() => clients.every((c) => c.text === clients[0]!.text), ms, "same text");
}
