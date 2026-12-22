import { OpenAccess } from "./access.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db/pool.js";
import { migrate } from "./db/migrate.js";
import { startServer } from "./server.js";
import { MemoryDocStore } from "./store/memory.js";
import { PgDocStore } from "./store/postgres.js";

const config = loadConfig();

let store;
let pool: ReturnType<typeof createPool> | null = null;
if (config.DATABASE_URL) {
  pool = createPool(config.DATABASE_URL);
  const applied = await migrate(pool);
  if (applied.length) console.log(`applied migrations: ${applied.join(", ")}`);
  store = new PgDocStore(pool);
} else {
  console.warn("DATABASE_URL not set: documents are kept in memory and lost on restart");
  store = new MemoryDocStore();
}

const server = await startServer({
  port: config.PORT,
  store,
  access: new OpenAccess(),
  allowedOrigins: config.allowedOrigins,
  snapshotEvery: config.SNAPSHOT_EVERY,
});
console.log(`collab server listening on ${server.url} (WebSocket: ${server.wsUrl})`);

// Graceful shutdown (e.g. during a deploy): stop accepting connections, let
// open documents save their snapshots, then close the database pool.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    console.log(`${signal} received, shutting down`);
    await server.close();
    await pool?.end();
    process.exit(0);
  });
}
