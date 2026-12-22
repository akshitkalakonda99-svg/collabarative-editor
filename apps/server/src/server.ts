import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Access } from "./access.js";
import { createApp } from "./app.js";
import { RoomManager } from "./room.js";
import type { DocStore } from "./store/types.js";
import { attachWebSockets } from "./ws.js";

export interface ServerOptions {
  port: number;
  store: DocStore;
  access: Access;
  allowedOrigins?: string[];
  snapshotEvery?: number;
  heartbeatMs?: number;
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
  const app = createApp();
  const http = createServer(app);
  const rooms = new RoomManager(opts.store, opts.snapshotEvery ?? 500);
  const ws = attachWebSockets(http, {
    rooms,
    access: opts.access,
    allowedOrigins: opts.allowedOrigins ?? [],
    ...(opts.heartbeatMs ? { heartbeatMs: opts.heartbeatMs } : {}),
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
