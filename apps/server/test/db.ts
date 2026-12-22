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
