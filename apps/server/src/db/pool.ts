import pg from "pg";

/**
 * A connection pool: opening a Postgres connection costs a network round trip
 * and some server memory, so we keep a few open and reuse them.
 */
export function createPool(connectionString: string): pg.Pool {
  return new pg.Pool({ connectionString, max: 10 });
}

export type { Pool, PoolClient } from "pg";
