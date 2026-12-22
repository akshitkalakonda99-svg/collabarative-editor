/**
 * Every character in the document gets an Id that never changes.
 *
 * - `site`: a random string per replica (per browser tab, or the server), so two
 *   replicas can never create the same Id.
 * - `counter`: a Lamport clock value. A replica always uses
 *   "highest counter I have ever seen + 1" for a new character, so a character
 *   typed on top of another always has a bigger counter than it.
 */
export interface Id {
  readonly counter: number;
  readonly site: string;
}

/**
 * Total order on Ids, identical on every replica.
 * Bigger counter wins; equal counters are broken by comparing site strings.
 * Returns a negative number if a < b, positive if a > b, 0 if equal.
 */
export function compareIds(a: Id, b: Id): number {
  if (a.counter !== b.counter) return a.counter - b.counter;
  if (a.site < b.site) return -1;
  if (a.site > b.site) return 1;
  return 0;
}

export function idsEqual(a: Id | null, b: Id | null): boolean {
  if (a === null || b === null) return a === b;
  return a.counter === b.counter && a.site === b.site;
}

/** Stable string form, used as a Map key. */
export function idKey(id: Id): string {
  return `${id.counter}@${id.site}`;
}

/** A short random site id. Not cryptographic; only needs to be unique per replica. */
export function randomSiteId(): string {
  return Math.random().toString(36).slice(2, 10);
}
