import { createHash, randomBytes } from "node:crypto";
import type { Pool } from "pg";
import type { User } from "../access.js";

const SESSION_DAYS = 30;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * Server-side sessions. The browser holds a random 256-bit token in an
 * httpOnly cookie; the database holds only its SHA-256 hash.
 * Logging out (or deleting the row) ends the session immediately, which a
 * self-contained JWT can't do.
 */
export class SessionStore {
  constructor(private readonly pool: Pool) {}

  async create(userId: string): Promise<{ token: string; expiresAt: Date }> {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 3600 * 1000);
    await this.pool.query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)", [
      hashToken(token),
      userId,
      expiresAt,
    ]);
    return { token, expiresAt };
  }

  async userFor(token: string): Promise<User | null> {
    const { rows } = await this.pool.query<{ id: string; display_name: string; email: string }>(
      `SELECT u.id, u.display_name, u.email FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [hashToken(token)],
    );
    const row = rows[0];
    return row ? { id: row.id, name: row.display_name, email: row.email } : null;
  }

  async destroy(token: string): Promise<void> {
    await this.pool.query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(token)]);
  }
}
