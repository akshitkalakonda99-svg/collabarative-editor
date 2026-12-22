import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Pool } from "pg";
import type { Access } from "./access.js";
import type { SessionStore } from "./auth/sessions.js";
import { createApp } from "./app.js";
import { RoomManager } from "./room.js";
import type { DocStore } from "./store/types.js";
import { attachWebSockets } from "./ws.js";

export interface ServerOptions {
  port: number;
  store: DocStore;
  access: Access;
  db?: { pool: Pool; sessions: SessionStore; bcryptCost: number; authRateLimitPerMinute?: number };
  allowedOrigins?: string[];
  secureCookies?: boolean;
  staticDir?: string;
  snapshotEvery?: number;
  heartbeatMs?: number;
  helloTimeoutMs?: number;
  maxDocNodes?: number;
  rateLimit?: { burst: number; perSecond: number };
}

export interface RunningServer {
  url: string;
  wsUrl: string;
  rooms: RoomManager;
  http: Server;
  close(): Promise<void>;
}

/** Wire everything together and start listening. Used by index.ts and the tests. */
export async function startServer(opts: ServerOptions): Promise<RunningServer> {
  const rooms = new RoomManager(opts.store, opts.snapshotEvery ?? 500, opts.maxDocNodes ?? 200_000);
  const allowedOrigins = opts.allowedOrigins ?? [];
  const app = createApp({
    rooms,
    access: opts.access,
    allowedOrigins,
    secureCookies: opts.secureCookies ?? false,
    ...(opts.db ? { db: opts.db } : {}),
    ...(opts.staticDir ? { staticDir: opts.staticDir } : {}),
  });
  const http = createServer(app);
  const ws = attachWebSockets(http, {
    rooms,
    access: opts.access,
    allowedOrigins,
    ...(opts.heartbeatMs ? { heartbeatMs: opts.heartbeatMs } : {}),
    ...(opts.helloTimeoutMs ? { helloTimeoutMs: opts.helloTimeoutMs } : {}),
    ...(opts.rateLimit ? { rateLimit: opts.rateLimit } : {}),
  });
  await new Promise<void>((resolve) => http.listen(opts.port, resolve));
  const { port } = http.address() as AddressInfo;
  return {
    url: `http://localhost:${port}`,
    wsUrl: `ws://localhost:${port}/ws`,
    rooms,
    http,
    async close() {
      await ws.close();
      await new Promise<void>((resolve) => http.close(() => resolve()));
    },
  };
}
