import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { Pool } from "pg";
import { RGA } from "@collab/crdt";
import { PgAccess } from "../src/access.js";
import { SessionStore } from "../src/auth/sessions.js";
import { startServer, type RunningServer } from "../src/server.js";
import { PgDocStore } from "../src/store/postgres.js";
import { client, settle, until } from "./helpers.js";
import { TEST_DB, freshDb } from "./db.js";

describe.skipIf(!TEST_DB)("accounts, documents and sharing", () => {
  let pool: Pool;
  let server: RunningServer;
  const open: Array<{ destroy(): void }> = [];

  beforeAll(async () => {
    pool = await freshDb();
    const sessions = new SessionStore(pool);
    server = await startServer({
      port: 0,
      store: new PgDocStore(pool),
      access: new PgAccess(pool, sessions),
      db: { pool, sessions, bcryptCost: 4, authRateLimitPerMinute: 10_000 }, // low cost keeps tests fast
    });
  });
  afterEach(() => {
    for (const c of open.splice(0)) c.destroy();
  });
  afterAll(async () => {
    await server?.close();
    await pool?.end();
  });

  /** A tiny API client that remembers its session cookie, like a browser. */
  function agent() {
    let cookie = "";
    const call = async (method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}) => {
      const res = await fetch(server.url + path, {
        method,
        headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...extraHeaders },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const set = res.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0]!;
      const json = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
      return { status: res.status, body: json as any, setCookie: set };
    };
    return {
      call,
      get cookie() {
        return cookie;
      },
      set cookie(v: string) {
        cookie = v;
      },
    };
  }

  let n = 0;
  async function newUser(name = "User") {
    const a = agent();
    const email = `user${++n}@test.local`;
    const res = await a.call("POST", "/api/auth/signup", { email, password: "correct horse", name });
    expect(res.status).toBe(201);
    return { a, email, id: res.body.user.id as string, name };
  }

  function socketFor(cookie: string, docId: string, site?: string) {
    const c = client(server, docId, { headers: { cookie }, ...(site ? { site } : {}) });
    open.push(c);
    return c;
  }

  describe("signup and login", () => {
    it("signup sets an httpOnly SameSite cookie and /me returns the user", async () => {
      const a = agent();
      const res = await a.call("POST", "/api/auth/signup", { email: "Asha@Test.local", password: "longpassword", name: "Asha" });
      expect(res.status).toBe(201);
      expect(res.setCookie).toMatch(/HttpOnly/i);
      expect(res.setCookie).toMatch(/SameSite=Lax/i);
      const me = await a.call("GET", "/api/auth/me");
      expect(me.body.user).toMatchObject({ name: "Asha", email: "asha@test.local" });
    });

    it("rejects duplicate emails regardless of case", async () => {
      const res = await agent().call("POST", "/api/auth/signup", { email: "ASHA@test.local", password: "longpassword", name: "Other" });
      expect(res.status).toBe(409);
    });

    it("rejects short passwords and bad emails", async () => {
      expect((await agent().call("POST", "/api/auth/signup", { email: "x@test.local", password: "short", name: "X" })).status).toBe(400);
      expect((await agent().call("POST", "/api/auth/signup", { email: "nope", password: "longpassword", name: "X" })).status).toBe(400);
    });

    it("gives the same answer for a wrong password and an unknown email", async () => {
      const wrongPw = await agent().call("POST", "/api/auth/login", { email: "asha@test.local", password: "wrongwrong" });
      const noUser = await agent().call("POST", "/api/auth/login", { email: "ghost@test.local", password: "wrongwrong" });
      expect(wrongPw.status).toBe(401);
      expect(noUser.status).toBe(401);
      expect(wrongPw.body.error).toBe(noUser.body.error);
    });

    it("logs in, and logout ends the session on the server", async () => {
      const a = agent();
      expect((await a.call("POST", "/api/auth/login", { email: "asha@test.local", password: "longpassword" })).status).toBe(200);
      const old = a.cookie;
      expect((await a.call("POST", "/api/auth/logout")).status).toBe(200);
      a.cookie = old; // replaying the old cookie must not work
      expect((await a.call("GET", "/api/auth/me")).status).toBe(401);
    });

    it("stores only a hash of the session token", async () => {
      const { a } = await newUser();
      const token = decodeURIComponent(a.cookie.split("=")[1]!);
      const { rows } = await pool.query("SELECT count(*)::int AS n FROM sessions WHERE token_hash = $1", [token]);
      expect(rows[0].n).toBe(0);
    });
  });

  describe("documents and roles", () => {
    it("creates and lists documents; others can't see them", async () => {
      const owner = await newUser("Owner");
      const created = await owner.a.call("POST", "/api/docs", { title: "Plan" });
      expect(created.status).toBe(201);
      const list = await owner.a.call("GET", "/api/docs");
      expect(list.body.docs.map((d: any) => d.title)).toContain("Plan");
      const stranger = await newUser("Stranger");
      expect((await stranger.a.call("GET", `/api/docs/${created.body.doc.id}`)).status).toBe(404);
      expect((await stranger.a.call("GET", "/api/docs")).body.docs).toEqual([]);
    });

    it("requires login for the document API and the WebSocket", async () => {
      expect((await agent().call("GET", "/api/docs")).status).toBe(401);
      const ws = new WebSocket(server.wsUrl);
      const code = await new Promise<number>((r) => ws.on("close", (c) => r(c)));
      expect(code).toBe(4401);
    });

    it("refuses a WebSocket for a document the user can't access", async () => {
      const owner = await newUser();
      const doc = (await owner.a.call("POST", "/api/docs", {})).body.doc;
      const stranger = await newUser();
      const c = socketFor(stranger.a.cookie, doc.id);
      await until(() => c.status === "offline" && (c as any).socket === null, 2000, "refused");
      expect(c.text).toBe("");
    });

    it("sharing: an editor can edit, a viewer can only watch", async () => {
      const owner = await newUser("Owner");
      const editor = await newUser("Ed");
      const viewer = await newUser("Vi");
      const doc = (await owner.a.call("POST", "/api/docs", { title: "Shared" })).body.doc;
      expect((await owner.a.call("POST", `/api/docs/${doc.id}/members`, { email: editor.email, role: "editor" })).status).toBe(201);
      expect((await owner.a.call("POST", `/api/docs/${doc.id}/members`, { email: viewer.email, role: "viewer" })).status).toBe(201);
      expect((await viewer.a.call("GET", "/api/docs")).body.docs[0]).toMatchObject({ title: "Shared", role: "viewer" });

      const o = socketFor(owner.a.cookie, doc.id);
      const e = socketFor(editor.a.cookie, doc.id);
      const v = socketFor(viewer.a.cookie, doc.id);
      await settle([o, e, v]);
      expect(v.role).toBe("viewer");
      e.insert(0, "from the editor");
      await settle([o, e, v]);
      expect(v.text).toBe("from the editor");

      // Bypass the client's own check and send ops as a viewer anyway: the server must refuse.
      const errors: string[] = [];
      const raw = new WebSocket(server.wsUrl, { headers: { cookie: viewer.a.cookie } });
      raw.on("message", (d) => {
        const m = JSON.parse(d.toString());
        if (m.t === "error") errors.push(m.code);
      });
      await new Promise((r) => raw.on("open", r));
      raw.send(JSON.stringify({ t: "hello", docId: doc.id, site: "vsite", lastSeq: 0 }));
      await new Promise((r) => setTimeout(r, 50));
      raw.send(JSON.stringify({ t: "ops", batchId: "x", ops: new RGA("vsite").insert(0, "hack") }));
      await until(() => errors.length > 0);
      expect(errors[0]).toBe("read_only");
      raw.close();
    });

    it("only the owner can share, and removing someone cuts their live connection", async () => {
      const owner = await newUser();
      const ed = await newUser();
      const doc = (await owner.a.call("POST", "/api/docs", {})).body.doc;
      await owner.a.call("POST", `/api/docs/${doc.id}/members`, { email: ed.email, role: "editor" });
      expect((await ed.a.call("POST", `/api/docs/${doc.id}/members`, { email: owner.email, role: "viewer" })).status).toBe(403);

      const raw = new WebSocket(server.wsUrl, { headers: { cookie: ed.a.cookie } });
      await new Promise((r) => raw.on("open", r));
      raw.send(JSON.stringify({ t: "hello", docId: doc.id, site: "edsite", lastSeq: 0 }));
      await new Promise((r) => raw.once("message", r));
      const closed = new Promise<number>((r) => raw.on("close", (c) => r(c)));
      expect((await owner.a.call("DELETE", `/api/docs/${doc.id}/members/${ed.id}`)).status).toBe(200);
      expect(await closed).toBe(4403);
      expect((await ed.a.call("GET", `/api/docs/${doc.id}`)).status).toBe(404);
    });

    it("deleting a document disconnects everyone and deletes its content", async () => {
      const owner = await newUser();
      const doc = (await owner.a.call("POST", "/api/docs", {})).body.doc;
      const c = socketFor(owner.a.cookie, doc.id);
      await settle([c]);
      c.insert(0, "soon gone");
      await settle([c]);
      expect((await owner.a.call("DELETE", `/api/docs/${doc.id}`)).status).toBe(200);
      await until(() => c.status === "offline");
      const { rows } = await pool.query("SELECT count(*)::int AS n FROM doc_ops WHERE doc_id = $1", [doc.id]);
      expect(rows[0].n).toBe(0);
    });

    it("renames: editors yes, viewers no", async () => {
      const owner = await newUser();
      const vi = await newUser();
      const doc = (await owner.a.call("POST", "/api/docs", {})).body.doc;
      await owner.a.call("POST", `/api/docs/${doc.id}/members`, { email: vi.email, role: "viewer" });
      expect((await owner.a.call("PATCH", `/api/docs/${doc.id}`, { title: "New name" })).status).toBe(200);
      expect((await vi.a.call("PATCH", `/api/docs/${doc.id}`, { title: "Nope" })).status).toBe(403);
      expect((await vi.a.call("GET", `/api/docs/${doc.id}`)).body.doc.title).toBe("New name");
    });
  });
});

describe.skipIf(!TEST_DB)("origin checks", () => {
  let pool: Pool;
  let server: RunningServer;
  beforeAll(async () => {
    pool = await freshDb();
    const sessions = new SessionStore(pool);
    server = await startServer({
      port: 0,
      store: new PgDocStore(pool),
      access: new PgAccess(pool, sessions),
      db: { pool, sessions, bcryptCost: 4 },
      allowedOrigins: ["https://good.example"],
    });
  });
  afterAll(async () => {
    await server?.close();
    await pool?.end();
  });

  it("rate-limits login attempts", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await fetch(server.url + "/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://good.example" },
        body: JSON.stringify({ email: "rl@test.local", password: "x" }),
      });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });

  it("refuses a WebSocket from another site's origin", async () => {
    const ws = new WebSocket(server.wsUrl, { headers: { origin: "https://evil.example" } });
    const err = await new Promise<Error>((r) => ws.on("error", r));
    expect(err.message).toMatch(/403/);
  });

  it("refuses state-changing requests from another origin", async () => {
    const res = await fetch(server.url + "/api/auth/logout", { method: "POST", headers: { origin: "https://evil.example" } });
    expect(res.status).toBe(403);
    const ok = await fetch(server.url + "/api/auth/logout", { method: "POST", headers: { origin: "https://good.example" } });
    expect(ok.status).toBe(200);
  });
});
