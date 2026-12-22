import { Router, type Request, type Response } from "express";
import { z } from "zod";
import type { Pool } from "pg";
import { SESSION_COOKIE, readCookie } from "../auth/cookies.js";
import { dummyHash, hashPassword, verifyPassword } from "../auth/passwords.js";
import type { SessionStore } from "../auth/sessions.js";
import { rateLimit } from "../rate-limit.js";

export interface AuthDeps {
  pool: Pool;
  sessions: SessionStore;
  bcryptCost: number;
  secureCookies: boolean;
  /** Login/signup attempts allowed per IP per minute (default 10). */
  authRateLimitPerMinute?: number;
}

const signupSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8, "Password must be at least 8 characters").max(200),
  name: z.string().trim().min(1).max(60),
});
const loginSchema = z.object({
  email: z.string().trim().toLowerCase().max(254),
  password: z.string().max(200),
});

export function authRoutes(deps: AuthDeps): Router {
  const r = Router();
  // A few attempts per minute per IP: slows down password guessing.
  const limiter = rateLimit({ windowMs: 60_000, max: deps.authRateLimitPerMinute ?? 10 });

  const setSession = async (res: Response, userId: string) => {
    const { token, expiresAt } = await deps.sessions.create(userId);
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true, // JavaScript can't read it, so an XSS bug can't steal it
      secure: deps.secureCookies, // only sent over HTTPS in production
      sameSite: "lax", // not sent on cross-site POSTs: blocks CSRF
      path: "/",
      expires: expiresAt,
    });
  };

  r.post("/signup", limiter, async (req: Request, res: Response) => {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "invalid input" });
    const { email, password, name } = parsed.data;
    const hash = await hashPassword(password, deps.bcryptCost);
    try {
      const { rows } = await deps.pool.query<{ id: string }>(
        "INSERT INTO users (email, password_hash, display_name) VALUES ($1, $2, $3) RETURNING id",
        [email, hash, name],
      );
      await setSession(res, rows[0]!.id);
      return res.status(201).json({ user: { id: rows[0]!.id, email, name } });
    } catch (err) {
      if ((err as { code?: string }).code === "23505") {
        return res.status(409).json({ error: "An account with that email already exists" });
      }
      throw err;
    }
  });

  r.post("/login", limiter, async (req: Request, res: Response) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "invalid input" });
    const { email, password } = parsed.data;
    const { rows } = await deps.pool.query<{ id: string; password_hash: string; display_name: string }>(
      "SELECT id, password_hash, display_name FROM users WHERE lower(email) = $1",
      [email],
    );
    const user = rows[0];
    const ok = await verifyPassword(password, user?.password_hash ?? (await dummyHash(deps.bcryptCost)));
    // Same message either way: don't reveal whether the email has an account.
    if (!user || !ok) return res.status(401).json({ error: "Wrong email or password" });
    await setSession(res, user.id);
    return res.json({ user: { id: user.id, email, name: user.display_name } });
  });

  r.post("/logout", async (req: Request, res: Response) => {
    const token = readCookie(req, SESSION_COOKIE);
    if (token) await deps.sessions.destroy(token);
    res.clearCookie(SESSION_COOKIE, { path: "/" });
    res.json({ ok: true });
  });

  r.get("/me", async (req: Request, res: Response) => {
    const token = readCookie(req, SESSION_COOKIE);
    const user = token ? await deps.sessions.userFor(token) : null;
    if (!user) return res.status(401).json({ error: "not logged in" });
    res.json({ user });
  });

  return r;
}
