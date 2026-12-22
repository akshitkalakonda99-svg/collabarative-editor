/**
 * Load test: N simulated users type into one document at the same time.
 * Measures broadcast latency: the time from one client creating an edit to
 * every other client receiving it, through a real server and real WebSockets.
 *
 * Run: npm run load-test -w @collab/server -- [clients] [secondsOfTyping]
 * With TEST_DATABASE_URL set, it uses PostgreSQL (persist-before-ack included).
 *
 * Clients and server share one machine, so this measures the server's own
 * overhead, not internet latency.
 */
import WebSocket from "ws";
import { CollabClient, type SocketLike } from "@collab/client";
import { idKey } from "@collab/crdt";
import { OpenAccess } from "../src/access.js";
import { startServer } from "../src/server.js";
import { MemoryDocStore } from "../src/store/memory.js";
import { PgDocStore } from "../src/store/postgres.js";
import { createPool } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";

const clients = Number(process.argv[2] ?? 10);
const seconds = Number(process.argv[3] ?? 10);
const charsPerSecond = 5; // a fast typist, per user

const dbUrl = process.env.TEST_DATABASE_URL;
let pool: ReturnType<typeof createPool> | null = null;
let store;
const docId = `load-${Date.now()}`;
if (dbUrl) {
  pool = createPool(dbUrl);
  await migrate(pool);
  const { rows } = await pool.query(
    "INSERT INTO users (email, password_hash, display_name) VALUES ($1, 'x', 'Load') RETURNING id",
    [`${docId}@load.local`],
  );
  await pool.query("INSERT INTO documents (id, owner_id) VALUES ($1, $2)", [docId, rows[0].id]);
  store = new PgDocStore(pool);
} else {
  store = new MemoryDocStore();
}

const server = await startServer({
  port: 0,
  store,
  access: new OpenAccess(),
  rateLimit: { burst: 10_000, perSecond: 10_000 },
  maxDocNodes: 10_000_000,
});

const sentAt = new Map<string, number>();
const latencies: number[] = [];
const all: CollabClient[] = [];
for (let i = 0; i < clients; i++) {
  const c = new CollabClient({
    docId,
    site: `u${i}`,
    createSocket: () => new WebSocket(server.wsUrl) as unknown as SocketLike,
    onRemoteChange: () => {},
  });
  // Wrap applyRemote to timestamp each op's arrival.
  const original = c.doc.applyRemote.bind(c.doc);
  c.doc.applyRemote = (ops) => {
    const now = performance.now();
    for (const op of ops) {
      if (op.type !== "insert") continue;
      const t = sentAt.get(idKey(op.id));
      if (t !== undefined) latencies.push(now - t);
    }
    return original(ops);
  };
  c.connect();
  all.push(c);
}
while (!all.every((c) => c.status === "connected")) await new Promise((r) => setTimeout(r, 10));

console.log(`${clients} clients, ${seconds}s of typing at ${charsPerSecond} chars/s each, store: ${dbUrl ? "PostgreSQL" : "memory"}`);
const timers = all.map((c) =>
  setInterval(() => {
    const ops = c.doc.insert(Math.floor(Math.random() * (c.text.length + 1)), "x");
    for (const op of ops) sentAt.set(idKey(op.id), performance.now());
    (c as unknown as { queue(ops: unknown[]): void }).queue(ops);
  }, 1000 / charsPerSecond),
);
await new Promise((r) => setTimeout(r, seconds * 1000));
timers.forEach(clearInterval);
while (!all.every((c) => c.unconfirmedOps === 0)) await new Promise((r) => setTimeout(r, 20));
await new Promise((r) => setTimeout(r, 300));

const converged = all.every((c) => c.text === all[0]!.text);
latencies.sort((a, b) => a - b);
const pct = (p: number) => latencies[Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length))]!.toFixed(1);
console.log(`edits: ${sentAt.size}, deliveries measured: ${latencies.length}, document length: ${all[0]!.text.length}`);
console.log(`broadcast latency  p50 ${pct(50)} ms   p95 ${pct(95)} ms   p99 ${pct(99)} ms   max ${pct(100)} ms`);
console.log(`all clients converged: ${converged}`);

all.forEach((c) => c.destroy());
await server.close();
await pool?.end();
process.exit(converged ? 0 : 1);
