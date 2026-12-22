import type { IncomingMessage } from "node:http";
import type { Pool } from "pg";
import type { Role } from "@collab/protocol";
import { SESSION_COOKIE, readCookie } from "./auth/cookies.js";
import type { SessionStore } from "./auth/sessions.js";

export interface User {
  id: string;
  name: string;
  email?: string;
}

/**
 * Who is connecting, and what may they do with a document.
 * The WebSocket layer asks these two questions and nothing else, so auth can
 * be swapped (open access in tests, sessions + Postgres in production).
 */
export interface Access {
  authenticate(req: IncomingMessage): Promise<User | null>;
  roleFor(user: User, docId: string): Promise<Role | null>;
}

/** Everyone may edit every document. Only for tests. */
export class OpenAccess implements Access {
  private n = 0;
  async authenticate(req: IncomingMessage): Promise<User> {
    const url = new URL(req.url ?? "/", "http://x");
    const name = url.searchParams.get("name") ?? `Guest ${++this.n}`;
    return { id: `guest:${name}`, name };
  }
  async roleFor(): Promise<Role> {
    return "editor";
  }
}

/** The real thing: session cookie -> user, doc_members table -> role. */
export class PgAccess implements Access {
  constructor(private readonly pool: Pool, private readonly sessions: SessionStore) {}

  async authenticate(req: IncomingMessage): Promise<User | null> {
    const token = readCookie(req, SESSION_COOKIE);
    return token ? this.sessions.userFor(token) : null;
  }

  async roleFor(user: User, docId: string): Promise<Role | null> {
    const { rows } = await this.pool.query<{ role: Role }>(
      "SELECT role FROM doc_members WHERE doc_id = $1 AND user_id = $2",
      [docId, user.id],
    );
    return rows[0]?.role ?? null;
  }
}
