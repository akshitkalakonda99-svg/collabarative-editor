import { z } from "zod";

/**
 * All configuration comes from environment variables, validated at startup
 * so a typo fails loudly instead of half-working.
 */
const schema = z.object({
  PORT: z.coerce.number().int().positive().default(3001),
  /** Postgres connection string. Without it, documents live in memory only. */
  DATABASE_URL: z.string().url().optional(),
  /** Comma-separated allowed browser origins for WebSockets, e.g. https://myapp.com */
  ALLOWED_ORIGINS: z.string().default(""),
  SNAPSHOT_EVERY: z.coerce.number().int().positive().default(500),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
});

export type Config = z.infer<typeof schema> & { allowedOrigins: string[] };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.parse(env);
  return {
    ...parsed,
    allowedOrigins: parsed.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean),
  };
}
