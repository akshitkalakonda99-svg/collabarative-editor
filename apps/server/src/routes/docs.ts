import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import type { Pool } from "pg";
import type { Role } from "@collab/protocol";
import type { Access, User } from "../access.js";
import type { RoomManager } from "../room.js";
import { CLOSE } from "../ws.js";

export interface DocDeps {
  pool: Pool;
  access: Access;
  rooms: RoomManager;
}

type AuthedRequest = Request & { user: User };

const titleSchema = z.string().trim().min(1).max(200);
const shareSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  role: z.enum(["editor", "viewer"]),
});

/**
 * Document and sharing API. Every route requires a logged-in user, and every
 * document route checks the user's role. A document the user can't see gets
 * 404 (not 403), so the API doesn't confirm that it exists.
 */
export function docRoutes(deps: DocDeps): Router {
  const r = Router();

  r.use(async (req: Request, res: Response, next: NextFunction) => {
    const user = await deps.access.authenticate(req);
    if (!user) return res.status(401).json({ error: "not logged in" });
    (req as AuthedRequest).user = user;
    next();
  });

  const roleOf = (req: Request) => deps.access.roleFor((req as AuthedRequest).user, String(req.params.id));
  const notFound = (res: Response) => res.status(404).json({ error: "document not found" });
  const need = (role: Role | null, allowed: Role[]) => role !== null && allowed.includes(role);

  r.get("/", async (req: Request, res: Response) => {
    const { rows } = await deps.pool.query(
      `SELECT d.id, d.title, d.updated_at AS "updatedAt", m.role, u.display_name AS "ownerName"
       FROM doc_members m
       JOIN documents d ON d.id = m.doc_id
       JOIN users u ON u.id = d.owner_id
       WHERE m.user_id = $1
       ORDER BY d.updated_at DESC`,
      [(req as AuthedRequest).user.id],
    );
    res.json({ docs: rows });
  });

  r.post("/", async (req: Request, res: Response) => {
    const title = titleSchema.safeParse(req.body?.title ?? "Untitled");
    if (!title.success) return res.status(400).json({ error: "title must be 1-200 characters" });
    const userId = (req as AuthedRequest).user.id;
    const client = await deps.pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query<{ id: string }>(
        "INSERT INTO documents (owner_id, title) VALUES ($1, $2) RETURNING id",
        [userId, title.data],
      );
      await client.query("INSERT INTO doc_members (doc_id, user_id, role) VALUES ($1, $2, 'owner')", [rows[0]!.id, userId]);
      await client.query("COMMIT");
      res.status(201).json({ doc: { id: rows[0]!.id, title: title.data, role: "owner" } });
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  r.get("/:id", async (req: Request, res: Response) => {
    const role = await roleOf(req);
    if (!role) return notFound(res);
    const { rows } = await deps.pool.query(
      `SELECT id, title, updated_at AS "updatedAt" FROM documents WHERE id = $1`,
      [req.params.id],
    );
    res.json({ doc: { ...rows[0], role } });
  });

  r.patch("/:id", async (req: Request, res: Response) => {
    const role = await roleOf(req);
    if (!role) return notFound(res);
    if (!need(role, ["owner", "editor"])) return res.status(403).json({ error: "viewers can't rename" });
    const title = titleSchema.safeParse(req.body?.title);
    if (!title.success) return res.status(400).json({ error: "title must be 1-200 characters" });
    await deps.pool.query("UPDATE documents SET title = $2, updated_at = now() WHERE id = $1", [req.params.id, title.data]);
    res.json({ ok: true });
  });

  r.delete("/:id", async (req: Request, res: Response) => {
    const role = await roleOf(req);
    if (!role) return notFound(res);
    if (role !== "owner") return res.status(403).json({ error: "only the owner can delete" });
    const id = String(req.params.id);
    await deps.rooms.disconnect(id, () => true, CLOSE.gone, "document deleted");
    await deps.pool.query("DELETE FROM documents WHERE id = $1", [id]);
    res.json({ ok: true });
  });

  r.get("/:id/members", async (req: Request, res: Response) => {
    if (!(await roleOf(req))) return notFound(res);
    const { rows } = await deps.pool.query(
      `SELECT u.id AS "userId", u.display_name AS name, u.email, m.role
       FROM doc_members m JOIN users u ON u.id = m.user_id
       WHERE m.doc_id = $1 ORDER BY (m.role = 'owner') DESC, u.display_name`,
      [req.params.id],
    );
    res.json({ members: rows });
  });

  r.post("/:id/members", async (req: Request, res: Response) => {
    const role = await roleOf(req);
    if (!role) return notFound(res);
    if (role !== "owner") return res.status(403).json({ error: "only the owner can share" });
    const parsed = shareSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "need an email and a role (editor or viewer)" });
    const { rows } = await deps.pool.query<{ id: string }>("SELECT id FROM users WHERE lower(email) = $1", [parsed.data.email]);
    const target = rows[0];
    if (!target) return res.status(404).json({ error: "No account with that email. Ask them to sign up first." });
    if (target.id === (req as AuthedRequest).user.id) return res.status(400).json({ error: "you already own this document" });
    await deps.pool.query(
      `INSERT INTO doc_members (doc_id, user_id, role) VALUES ($1, $2, $3)
       ON CONFLICT (doc_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
      [req.params.id, target.id, parsed.data.role],
    );
    // If they're connected now, make them reconnect so their new role applies.
    await deps.rooms.disconnect(String(req.params.id), (c) => c.user.id === target.id, 4000, "role changed");
    res.status(201).json({ ok: true });
  });

  r.delete("/:id/members/:userId", async (req: Request, res: Response) => {
    const role = await roleOf(req);
    if (!role) return notFound(res);
    if (role !== "owner") return res.status(403).json({ error: "only the owner can remove people" });
    const result = await deps.pool.query(
      "DELETE FROM doc_members WHERE doc_id = $1 AND user_id = $2 AND role <> 'owner'",
      [req.params.id, req.params.userId],
    );
    if (result.rowCount === 0) return res.status(404).json({ error: "not a removable member" });
    await deps.rooms.disconnect(String(req.params.id), (c) => c.user.id === req.params.userId, CLOSE.forbidden, "access removed");
    res.json({ ok: true });
  });

  return r;
}
