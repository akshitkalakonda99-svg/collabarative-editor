import express, { type Express } from "express";

/** The HTTP API. Auth and document routes are added on Day 6. */
export function createApp(): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "100kb" }));
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });
  return app;
}
