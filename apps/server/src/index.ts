import { OpenAccess } from "./access.js";
import { startServer } from "./server.js";
import { MemoryDocStore } from "./store/memory.js";

const port = Number(process.env.PORT ?? 3001);

const server = await startServer({ port, store: new MemoryDocStore(), access: new OpenAccess() });
console.log(`collab server listening on ${server.url} (WebSocket: ${server.wsUrl})`);
