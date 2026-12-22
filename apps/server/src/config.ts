import { z } from "zod";

/**
 * All configuration comes from environment variables, validated at startup
 * so a typo fails loudly instead of half-working.
 */
const schema = z.object({
  PORT: z.coerce.number().int().positive().default(3001),
  /** Postgres connection string (required). */
  DATABASE_URL: z
    .string({ error: "DATABASE_URL is not set. Copy .env.example to apps/server/.env (cp .env.example apps/server/.env)" })
    .min(1, "DATABASE_URL is empty. Set it in apps/server/.env, e.g. postgres://postgres:postgres@localhost:5432/collab"),
  /** Comma-separated allowed browser origins, e.g. https://myapp.com. Empty = allow any (development only). */
  ALLOWED_ORIGINS: z.string().default(""),
  SNAPSHOT_EVERY: z.coerce.number().int().positive().default(500),
  BCRYPT_COST: z.coerce.number().int().min(4).max(15).default(12),
  /** Folder with the built web app to serve (production). */
  STATIC_DIR: z.string().optional(),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  /** Set to 1 to run the production build over plain http://localhost (Docker on your laptop). Never on a real deployment. */
  INSECURE_COOKIES: z.enum(["0", "1"]).default("0"),
});

export type Config = z.infer<typeof schema> & { allowedOrigins: string[] };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    for (const issue of result.error.issues) console.error(`config error: ${issue.path.join(".")}: ${issue.message}`);
    process.exit(1);
  }
  const parsed = result.data;
  const allowedOrigins = parsed.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean);
  if (parsed.NODE_ENV === "production" && allowedOrigins.length === 0) {
    console.error("config error: ALLOWED_ORIGINS must be set in production (e.g. https://your-app.onrender.com)");
    process.exit(1);
  }
  return { ...parsed, allowedOrigins };
}
