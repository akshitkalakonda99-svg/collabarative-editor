import type { Pool } from "pg";
import { createPool } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";

/** Tests that need Postgres run only when TEST_DATABASE_URL is set (CI sets it). */
export const TEST_DB = process.env.TEST_DATABASE_URL;

/** Wipe the test database and apply all migrations. Only ever point this at a throwaway database. */
export async function freshDb(): Promise<Pool> {
  const pool = createPool(TEST_DB!);
  await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate(pool);
  return pool;
}

/** Create a document row (and an owner) so op-log rows have something to belong to. */
export async function seedDoc(pool: Pool, docId: string): Promise<void> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, display_name) VALUES ($1, 'x', 'Seed') RETURNING id`,
    [`seed-${docId}@test.local`],
  );
  await pool.query("INSERT INTO documents (id, owner_id) VALUES ($1, $2)", [docId, rows[0]!.id]);
}
