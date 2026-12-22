/**
 * Property-based tests: fast-check generates thousands of random scenarios
 * (who types what, where, and in which order edits are delivered) and checks
 * that the CRDT's guarantees hold in every one. If a scenario fails,
 * fast-check shrinks it to the smallest failing example.
 */
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { RGA, type Op, type TextChange } from "../src/index.js";

type Action =
  | { kind: "insert"; replica: number; pos: number; text: string }
  | { kind: "delete"; replica: number; pos: number; len: number }
  | { kind: "deliver"; from: number; to: number; count: number };

const REPLICAS = 3;

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  fc.record({
    kind: fc.constant("insert" as const),
    replica: fc.nat(REPLICAS - 1),
    pos: fc.nat(),
    text: fc.string({ minLength: 1, maxLength: 4, unit: fc.constantFrom("a", "b", "c", "x", " ") }),
  }),
  fc.record({
    kind: fc.constant("delete" as const),
    replica: fc.nat(REPLICAS - 1),
    pos: fc.nat(),
    len: fc.integer({ min: 1, max: 3 }),
  }),
  fc.record({
    kind: fc.constant("deliver" as const),
    from: fc.nat(REPLICAS - 1),
    to: fc.nat(REPLICAS - 1),
    count: fc.integer({ min: 1, max: 5 }),
  }),
);

function applyChanges(text: string, changes: TextChange[]): string {
  for (const c of changes) {
    text = c.type === "insert"
      ? text.slice(0, c.index) + c.text + text.slice(c.index)
      : text.slice(0, c.index) + text.slice(c.index + c.length);
  }
  return text;
}

/**
 * Run a scenario. Each replica has an outbox per peer; "deliver" moves some
 * ops from one outbox, in order (like a network connection). At the end
 * everything is delivered in a random order.
 */
function run(actions: Action[], finalOrderSeed: number) {
  const docs = Array.from({ length: REPLICAS }, (_, i) => new RGA(`site${i}`));
  const mirrors = docs.map(() => "");
  const outbox: Op[][][] = docs.map(() => docs.map(() => []));
  const all: Op[] = [];

  const send = (from: number, ops: Op[]) => {
    all.push(...ops);
    for (let to = 0; to < REPLICAS; to++) if (to !== from) outbox[from]![to]!.push(...ops);
  };

  for (const a of actions) {
    if (a.kind === "insert") {
      const doc = docs[a.replica]!;
      const pos = a.pos % (doc.toString().length + 1);
      send(a.replica, doc.insert(pos, a.text));
      mirrors[a.replica] = doc.toString();
    } else if (a.kind === "delete") {
      const doc = docs[a.replica]!;
      const len = doc.toString().length;
      if (len === 0) continue;
      const pos = a.pos % len;
      send(a.replica, doc.delete(pos, Math.min(a.len, len - pos)));
      mirrors[a.replica] = doc.toString();
    } else if (a.from !== a.to) {
      const queue = outbox[a.from]![a.to]!;
      const batch = queue.splice(0, a.count);
      const changes = docs[a.to]!.applyRemote(batch);
      mirrors[a.to] = applyChanges(mirrors[a.to]!, changes);
      // The editor view built from TextChanges must always match the CRDT.
      expect(mirrors[a.to]).toBe(docs[a.to]!.toString());
    }
  }

  // Final delivery: every op to every replica, in a shuffled order.
  const rand = mulberry32(finalOrderSeed);
  for (let i = 0; i < REPLICAS; i++) {
    const shuffled = [...all].sort(() => rand() - 0.5);
    const changes = docs[i]!.applyRemote(shuffled);
    mirrors[i] = applyChanges(mirrors[i]!, changes);
  }
  return { docs, mirrors, all };
}

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const scenario = fc.tuple(fc.array(actionArb, { maxLength: 60 }), fc.integer());

describe("CRDT properties", () => {
  it("converges: all replicas end with identical text", async () => {
    await fc.assert(
      fc.property(scenario, ([actions, seed]) => {
        const { docs } = run(actions, seed);
        const text = docs[0]!.toString();
        for (const d of docs) expect(d.toString()).toBe(text);
        for (const d of docs) expect(d.pendingCount).toBe(0);
      }),
      { numRuns: 1500 },
    );
  });

  it("the editor view built from TextChanges always matches the CRDT", async () => {
    await fc.assert(
      fc.property(scenario, ([actions, seed]) => {
        const { docs, mirrors } = run(actions, seed);
        docs.forEach((d, i) => expect(mirrors[i]).toBe(d.toString()));
      }),
      { numRuns: 500 },
    );
  });

  it("is idempotent: redelivering every op changes nothing", async () => {
    await fc.assert(
      fc.property(scenario, ([actions, seed]) => {
        const { docs, all } = run(actions, seed);
        for (const d of docs) {
          const before = d.toString();
          expect(d.applyRemote(all)).toEqual([]);
          expect(d.toString()).toBe(before);
        }
      }),
      { numRuns: 300 },
    );
  });

  it("snapshots rebuild the same replica", async () => {
    await fc.assert(
      fc.property(scenario, ([actions, seed]) => {
        const { docs } = run(actions, seed);
        const copy = RGA.fromOps(docs[0]!.toOps(), "copy");
        expect(copy.toString()).toBe(docs[0]!.toString());
        expect(copy.debugNodes().map((n) => n.id)).toEqual(docs[0]!.debugNodes().map((n) => n.id));
      }),
      { numRuns: 300 },
    );
  });

  it("merging snapshots works like merging ops", async () => {
    await fc.assert(
      fc.property(scenario, ([actions, seed]) => {
        // Fresh replicas exchange full snapshots instead of individual ops.
        const { docs } = run(actions.filter((a) => a.kind !== "deliver"), seed);
        const merged = new RGA("m");
        for (const d of docs) merged.applyRemote(d.toOps());
        expect(merged.toString()).toBe(docs[0]!.toString());
      }),
      { numRuns: 300 },
    );
  });
});
