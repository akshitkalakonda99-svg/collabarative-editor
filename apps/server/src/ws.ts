import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { randomUUID } from "node:crypto";
import { WebSocketServer, type WebSocket } from "ws";
import { LIMITS, parseClientMessage, type ServerMessage } from "@collab/protocol";
import type { Access, User } from "./access.js";
import { SubmitError, type Conn, type RoomManager } from "./room.js";
import { TokenBucket } from "./token-bucket.js";

export interface WsOptions {
  rooms: RoomManager;
  access: Access;
  /** Allowed values of the Origin header. Empty = allow any (tests only). */
  allowedOrigins: string[];
  /** How long a new connection has to say hello (ms). */
  helloTimeoutMs?: number;
  heartbeatMs?: number;
  /** Per-connection message rate limit: burst size and sustained rate. */
  rateLimit?: { burst: number; perSecond: number };
}

/** Close codes in the 4xxx range are ours; the client won't retry 44xx. */
export const CLOSE = {
  unauthorized: 4401,
  forbidden: 4403,
  /** The document was deleted. */
  gone: 4404,
  helloTimeout: 4408,
  /** Too many messages, for too long. */
  rateLimited: 4429,
} as const;

const COLORS = ["#e6194b", "#3cb44b", "#4363d8", "#f58231", "#911eb4", "#42d4f4", "#f032e6", "#9a6324"];

/**
 * Attach the WebSocket endpoint (/ws) to an HTTP server.
 *
 * Connection lifecycle:
 * 1. HTTP upgrade request: check the Origin header, identify the user
 *    (cookie). Unknown user -> close with 4401.
 * 2. Client sends `hello {docId, site, lastSeq}` within a few seconds.
 * 3. Check the user's role on that document. No access -> close with 4403.
 * 4. Join the document's room, which sends `sync`.
 * 5. Then `ops` and `presence` messages until the socket closes.
 */
export function attachWebSockets(server: Server, opts: WsOptions): { close(): Promise<void> } {
  const wss = new WebSocketServer({ noServer: true, maxPayload: LIMITS.maxMessageBytes });
  let colorIndex = 0;
  /** Leaves still being processed (each may save a snapshot). Awaited on shutdown. */
  const leaving = new Set<Promise<void>>();

  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    if (path !== "/ws") return socket.destroy();
    // Browsers always send Origin on WebSocket requests. Checking it stops a
    // malicious site from opening a socket with the victim's cookies
    // (cross-site WebSocket hijacking).
    const origin = req.headers.origin;
    if (opts.allowedOrigins.length > 0 && (!origin || !opts.allowedOrigins.includes(origin))) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return socket.destroy();
    }
    opts.access
      .authenticate(req)
      .then((user) => {
        wss.handleUpgrade(req, socket, head, (ws) => {
          if (!user) return ws.close(CLOSE.unauthorized, "not logged in");
          onConnection(ws, user);
        });
      })
      .catch(() => socket.destroy());
  });

  function onConnection(ws: WebSocket, user: User): void {
    // Without an error listener, a protocol error on one socket (for example a
    // message over maxPayload) is thrown as an uncaught exception and crashes
    // the whole server. ws closes the socket itself; we just log it.
    ws.on("error", (err) => console.warn("websocket error:", err.message));
    const alive = { value: true };
    ws.on("pong", () => (alive.value = true));
    (ws as WebSocket & { alive?: typeof alive }).alive = alive;

    const send = (msg: ServerMessage) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    };
    const helloTimer = setTimeout(() => ws.close(CLOSE.helloTimeout, "no hello"), opts.helloTimeoutMs ?? 10_000);

    const bucket = new TokenBucket(opts.rateLimit?.burst ?? 200, opts.rateLimit?.perSecond ?? 50);
    let strikes = 0;
    let joined: Promise<{ room: Awaited<ReturnType<RoomManager["get"]>>; conn: Conn } | null> | null = null;

    ws.on("message", (data, isBinary) => {
      if (!bucket.take()) {
        // Drop the message. Keep flooding and the connection is closed.
        if (++strikes > 50) return ws.close(CLOSE.rateLimited, "too many messages");
        return send({ t: "error", code: "rate_limited", message: "slow down" });
      }
      if (isBinary) return send({ t: "error", code: "bad_message", message: "text frames only" });
      const msg = parseClientMessage(data.toString());
      if (!msg) return send({ t: "error", code: "bad_message", message: "invalid message" });

      if (msg.t === "hello") {
        if (joined) return send({ t: "error", code: "bad_message", message: "already joined" });
        clearTimeout(helloTimer);
        joined = (async () => {
          const role = await opts.access.roleFor(user, msg.docId);
          if (!role) {
            ws.close(CLOSE.forbidden, "no access to this document");
            return null;
          }
          const room = await opts.rooms.get(msg.docId);
          const conn: Conn = {
            clientId: randomUUID(),
            site: msg.site,
            user,
            role,
            color: COLORS[colorIndex++ % COLORS.length]!,
            presence: null,
            send,
            close: (code, reason) => ws.close(code, reason),
          };
          if (ws.readyState !== ws.OPEN) return null;
          await room.join(conn, msg.lastSeq);
          return { room, conn };
        })().catch(() => {
          ws.close(1011, "server error");
          return null;
        });
        return;
      }

      if (!joined) return send({ t: "error", code: "bad_message", message: "say hello first" });
      void joined.then((j) => {
        if (!j) return;
        if (msg.t === "ops") {
          j.room.submit(j.conn, msg.batchId, msg.ops).catch((err: unknown) => {
            const code = err instanceof SubmitError ? err.code : "server_error";
            const message = err instanceof SubmitError ? err.message : "could not save edit";
            send({ t: "error", code, message });
          });
        } else if (msg.t === "presence") {
          j.room.presence(j.conn, msg.anchor, msg.head);
        }
      });
    });

    ws.on("close", () => {
      clearTimeout(helloTimer);
      if (!joined) return;
      const done = joined
        .then(async (j) => {
          if (!j) return;
          await j.room.leave(j.conn);
          await opts.rooms.release(j.room);
        })
        .catch((err: unknown) => console.error("error while leaving room", err))
        .finally(() => leaving.delete(done));
      leaving.add(done);
    });
  }

  // Heartbeat: ping every client; terminate ones that didn't answer the last ping.
  // Catches dead connections (laptop lid closed, network gone) that never send a close.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      const alive = (ws as WebSocket & { alive?: { value: boolean } }).alive;
      if (alive && !alive.value) {
        ws.terminate();
        continue;
      }
      if (alive) alive.value = false;
      ws.ping();
    }
  }, opts.heartbeatMs ?? 30_000);

  return {
    /** Graceful shutdown: disconnect everyone, then wait for rooms to save. */
    async close() {
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      await new Promise((r) => setImmediate(r)); // let 'close' events fire
      while (leaving.size > 0) await Promise.all([...leaving]);
    },
  };
}
