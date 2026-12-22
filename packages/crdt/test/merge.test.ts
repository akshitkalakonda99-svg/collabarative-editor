import { describe, expect, it } from "vitest";
import { RGA, type Op, type TextChange } from "../src/index.js";

/** Apply TextChanges to a plain string, the way an editor would. */
function applyChanges(text: string, changes: TextChange[]): string {
  for (const c of changes) {
    text = c.type === "insert"
      ? text.slice(0, c.index) + c.text + text.slice(c.index)
      : text.slice(0, c.index) + text.slice(c.index + c.length);
  }
  return text;
}

describe("RGA merging (hand-written cases)", () => {
  it("syncs one replica's edits to another", () => {
    const a = new RGA("a");
    const b = new RGA("b");
    b.applyRemote(a.insert(0, "hello"));
    b.applyRemote(a.delete(0));
    expect(b.toString()).toBe("ello");
  });

  it("concurrent inserts at the same spot: bigger id goes first, on both sides", () => {
    const a = new RGA("a");
    const b = new RGA("b");
    b.applyRemote(a.insert(0, "CAT"));
    const x = a.insert(1, "X"); // id 4@a
    const y = b.insert(1, "Y"); // id 4@b (b saw counter 3)
    a.applyRemote(y);
    b.applyRemote(x);
    expect(a.toString()).toBe("CYXAT");
    expect(b.toString()).toBe("CYXAT");
  });

  it("concurrent words don't interleave", () => {
    const a = new RGA("a");
    const b = new RGA("b");
    const base = a.insert(0, "[]");
    b.applyRemote(base);
    const fromA = a.insert(1, "alice");
    const fromB = b.insert(1, "bob");
    a.applyRemote(fromB);
    b.applyRemote(fromA);
    expect(a.toString()).toBe(b.toString());
    expect(["[alicebob]", "[bobalice]"]).toContain(a.toString());
  });

  it("a delete racing an insert after the same character keeps the insert", () => {
    const a = new RGA("a");
    const b = new RGA("b");
    b.applyRemote(a.insert(0, "ab"));
    const del = a.delete(1); // a deletes "b"
    const ins = b.insert(2, "c"); // b types "c" after "b"
    a.applyRemote(ins);
    b.applyRemote(del);
    expect(a.toString()).toBe("ac");
    expect(b.toString()).toBe("ac");
  });

  it("is idempotent: applying the same ops twice changes nothing", () => {
    const a = new RGA("a");
    const b = new RGA("b");
    const ops = [...a.insert(0, "hey"), ...a.delete(1)];
    b.applyRemote(ops);
    const changes = b.applyRemote(ops);
    expect(changes).toEqual([]);
    expect(b.toString()).toBe("hy");
  });

  it("buffers ops that arrive before their parent", () => {
    const a = new RGA("a");
    const b = new RGA("b");
    const ops = a.insert(0, "abc");
    b.applyRemote([ops[2]!]); // "c" first: its parent "b" is unknown
    expect(b.toString()).toBe("");
    expect(b.pendingCount).toBe(1);
    b.applyRemote([ops[1]!]);
    expect(b.pendingCount).toBe(2);
    b.applyRemote([ops[0]!]); // now everything can be placed
    expect(b.toString()).toBe("abc");
    expect(b.pendingCount).toBe(0);
  });

  it("buffers a delete that arrives before its insert", () => {
    const a = new RGA("a");
    const b = new RGA("b");
    const ins = a.insert(0, "x");
    const del = a.delete(0);
    b.applyRemote(del);
    expect(b.pendingCount).toBe(1);
    b.applyRemote(ins);
    expect(b.toString()).toBe("");
    expect(b.pendingCount).toBe(0);
  });

  it("returns text changes that reproduce the document", () => {
    const a = new RGA("a");
    const b = new RGA("b");
    let mirror = "";
    mirror = applyChanges(mirror, b.applyRemote(a.insert(0, "hello world")));
    mirror = applyChanges(mirror, b.applyRemote(a.delete(5, 6)));
    mirror = applyChanges(mirror, b.applyRemote(a.insert(0, ">> ")));
    expect(mirror).toBe(b.toString());
    expect(mirror).toBe(">> hello");
  });

  it("advances the Lamport clock past remote counters", () => {
    const a = new RGA("a");
    const b = new RGA("b");
    a.insert(0, "12345");
    b.applyRemote(a.toOps());
    const [op] = b.insert(0, "x");
    expect(op!.id.counter).toBe(6);
  });

  it("snapshot round-trip keeps text, tombstones and order", () => {
    const a = new RGA("a");
    a.insert(0, "hello world");
    a.delete(0, 6);
    a.insert(5, "!");
    const copy = RGA.fromOps(a.toOps(), "copy");
    expect(copy.toString()).toBe(a.toString());
    expect(copy.debugNodes().map((n) => [n.value, n.deleted])).toEqual(
      a.debugNodes().map((n) => [n.value, n.deleted]),
    );
  });

  it("has() reports applied, pending and unknown ops", () => {
    const a = new RGA("a");
    const b = new RGA("b");
    const ops = a.insert(0, "ab");
    expect(b.has(ops[0]!)).toBe(false);
    b.applyRemote([ops[1]!]);
    expect(b.has(ops[1]!)).toBe(true); // pending
    b.applyRemote([ops[0]!]);
    expect(b.has(ops[0]!)).toBe(true);
    const del: Op = { type: "delete", id: ops[0]!.id };
    expect(b.has(del)).toBe(false);
    b.applyRemote([del]);
    expect(b.has(del)).toBe(true);
  });
});

describe("cursor helpers", () => {
  it("a cursor anchored to an id survives remote inserts before it", () => {
    const a = new RGA("a");
    const b = new RGA("b");
    b.applyRemote(a.insert(0, "world"));
    const anchor = b.idBefore(5); // cursor at the end of "world"
    b.applyRemote(a.insert(0, "hello "));
    expect(b.indexAfter(anchor)).toBe(11);
  });

  it("a cursor after a deleted character falls back to the nearest visible one", () => {
    const doc = new RGA("a");
    doc.insert(0, "abcd");
    const anchor = doc.idBefore(3); // after "c"
    doc.delete(1, 2); // remove "bc"
    expect(doc.indexAfter(anchor)).toBe(1); // after "a"
  });

  it("start of document maps to null and back", () => {
    const doc = new RGA("a");
    doc.insert(0, "x");
    expect(doc.idBefore(0)).toBeNull();
    expect(doc.indexAfter(null)).toBe(0);
  });
});
