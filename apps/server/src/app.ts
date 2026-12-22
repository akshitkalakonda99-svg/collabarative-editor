import express, { type Express, type NextFunction, type Request, type Response } from "express";
import type { Pool } from "pg";
import type { Access } from "./access.js";
import type { SessionStore } from "./auth/sessions.js";
import type { RoomManager } from "./room.js";
import { authRoutes } from "./routes/auth.js";
import { docRoutes } from "./routes/docs.js";

export interface AppDeps {
  rooms: RoomManager;
  access: Access;
  /** Present when running with Postgres: enables accounts and the document API. */
  db?: { pool: Pool; sessions: SessionStore; bcryptCost: number; authRateLimitPerMinute?: number };
  allowedOrigins: string[];
  secureCookies: boolean;
  /** Folder with the built React app, served in production. */
  staticDir?: string;
}

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1); // behind one reverse proxy (the hosting platform) in production
  app.use(express.json({ limit: "100kb" }));

  // Defence in depth against CSRF (SameSite=Lax cookies already block it in
  // modern browsers): state-changing requests must come from our own origin.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method) || deps.allowedOrigins.length === 0) return next();
    const origin = req.headers.origin;
    if (origin && !deps.allowedOrigins.includes(origin)) return res.status(403).json({ error: "bad origin" });
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  if (deps.db) {
    app.use("/api/auth", authRoutes({ ...deps.db, secureCookies: deps.secureCookies }));
    app.use("/api/docs", docRoutes({ pool: deps.db.pool, access: deps.access, rooms: deps.rooms }));
  }

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "not found" });
  });

  if (deps.staticDir) {
    const dir = deps.staticDir;
    app.use(express.static(dir, { index: false, maxAge: "1h" }));
    // Single-page app: any other path gets index.html and React routes it.
    app.get(/.*/, (_req, res) => res.sendFile("index.html", { root: dir }));
  }

  // Express 5 sends errors thrown in async handlers here.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    res.status(500).json({ error: "something went wrong" });
  });

  return app;
}
