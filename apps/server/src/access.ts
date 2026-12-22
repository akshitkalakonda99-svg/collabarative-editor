import type { IncomingMessage } from "node:http";
import type { Role } from "@collab/protocol";

export interface User {
  id: string;
  name: string;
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

/** Everyone may edit every document. Only for tests and local experiments. */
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
