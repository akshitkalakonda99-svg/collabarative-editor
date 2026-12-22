/**
 * `npm run doctor`: checks the local setup step by step and says what to fix.
 * Paste its output when asking for help.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import pg from "pg";
import { loadDotEnv } from "../src/env.js";
import { explainDbError } from "../src/db/explain.js";

let problems = 0;
const ok = (msg: string) => console.log(`  ok    ${msg}`);
const bad = (msg: string, fix: string) => {
  problems++;
  console.log(`  FAIL  ${msg}\n        -> ${fix}`);
};
const info = (msg: string) => console.log(`  info  ${msg}`);

console.log("Checking your setup...\n");

// 1. Node version
const [major, minor] = process.versions.node.split(".").map(Number) as [number, number];
if (major > 22 || (major === 22 && minor >= 12)) ok(`Node ${process.versions.node}`);
else bad(`Node ${process.versions.node} is too old`, "Install Node 22 LTS (https://nodejs.org) and run npm install again.");

// 2. .env file
const envPath = resolve(process.cwd(), ".env");
if (existsSync(envPath)) {
  loadDotEnv(envPath);
  ok(`found ${envPath}`);
} else {
  bad("apps/server/.env is missing", "From the project folder run: cp .env.example apps/server/.env");
}

// 3. DATABASE_URL and the database itself
const url = process.env.DATABASE_URL;
if (!url) {
  bad("DATABASE_URL is not set", "Put DATABASE_URL=postgres://postgres:postgres@localhost:5432/collab in apps/server/.env");
} else {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 3000 });
  try {
    await client.connect();
    ok("connected to PostgreSQL");
    const migrations = await client
      .query<{ name: string }>("SELECT name FROM schema_migrations ORDER BY name")
      .then((r) => r.rows.map((x) => x.name))
      .catch(() => []);
    if (migrations.length >= 2) ok(`migrations applied: ${migrations.join(", ")}`);
    else info("migrations not applied yet (the server applies them when it starts)");
    if (migrations.length >= 2) {
      const users = (await client.query<{ n: number }>("SELECT count(*)::int AS n FROM users")).rows[0]!.n;
      if (users === 0) info("no accounts yet: use Sign up first (a fresh database is empty, so Log in can't work yet)");
      else ok(`${users} account(s) exist`);
    }
  } catch (err) {
    bad("can't use PostgreSQL", explainDbError(err, url));
  } finally {
    await client.end().catch(() => undefined);
  }
}

// 4. Is the app running?
const port = Number(process.env.PORT ?? 3001);
const health = await fetch(`http://localhost:${port}/api/health`).then((r) => r.ok, () => false);
if (health) ok(`server is running on http://localhost:${port}`);
else bad(`server isn't answering on http://localhost:${port}`, "Run npm run dev in the project folder and read the [server] lines for an error.");
const web = await fetch("http://localhost:5173/").then((r) => r.ok, () => false);
if (web) ok("web app is running on http://localhost:5173");
else info("web app isn't running on http://localhost:5173 (npm run dev starts it)");

console.log(problems === 0 ? "\nAll good." : `\n${problems} problem(s) found. Fix the first one, then run npm run doctor again.`);
process.exit(problems === 0 ? 0 : 1);
