import { loadDotEnv } from "./env.js";
import { PgAccess } from "./access.js";
import { explainDbError } from "./db/explain.js";
import { SessionStore } from "./auth/sessions.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db/pool.js";
import { migrate } from "./db/migrate.js";
import { startServer } from "./server.js";
import { PgDocStore } from "./store/postgres.js";

const envFile = loadDotEnv();
if (envFile) console.log(`loaded settings from ${envFile}`);
const config = loadConfig();

const pool = createPool(config.DATABASE_URL);
try {
  const applied = await migrate(pool);
  if (applied.length) console.log(`applied migrations: ${applied.join(", ")}`);
} catch (err) {
  console.error(`\nCan't start: ${explainDbError(err, config.DATABASE_URL)}\n`);
  process.exit(1);
}

const sessions = new SessionStore(pool);
const server = await startServer({
  port: config.PORT,
  store: new PgDocStore(pool),
  access: new PgAccess(pool, sessions),
  db: { pool, sessions, bcryptCost: config.BCRYPT_COST },
  allowedOrigins: config.allowedOrigins,
  secureCookies: config.NODE_ENV === "production" && config.INSECURE_COOKIES !== "1",
  snapshotEvery: config.SNAPSHOT_EVERY,
  ...(config.STATIC_DIR ? { staticDir: config.STATIC_DIR } : {}),
});
console.log(`collab server listening on ${server.url} (WebSocket: ${server.wsUrl})`);

// Graceful shutdown (e.g. during a deploy): stop accepting connections, let
// open documents save their snapshots, then close the database pool.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    console.log(`${signal} received, shutting down`);
    await server.close();
    await pool.end();
    process.exit(0);
  });
}
