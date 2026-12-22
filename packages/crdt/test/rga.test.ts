import { describe, expect, it } from "vitest";
import { RGA } from "../src/index.js";

describe("RGA local editing", () => {
  it("starts empty", () => {
    expect(new RGA("a").toString()).toBe("");
  });

  it("inserts text at the start, middle and end", () => {
    const doc = new RGA("a");
    doc.insert(0, "CT");
    doc.insert(1, "A"); // middle
    doc.insert(3, "S"); // end
    doc.insert(0, ">"); // start
    expect(doc.toString()).toBe(">CATS");
  });

  it("returns one op per character, each chained after the previous", () => {
    const doc = new RGA("a");
    const ops = doc.insert(0, "hey");
    expect(ops).toHaveLength(3);
    expect(ops[0]!.after).toBeNull();
    expect(ops[1]!.after).toEqual(ops[0]!.id);
    expect(ops[2]!.after).toEqual(ops[1]!.id);
  });

  it("ticks the Lamport clock once per character", () => {
    const doc = new RGA("a");
    const ops = doc.insert(0, "abc");
    expect(ops.map((o) => o.id.counter)).toEqual([1, 2, 3]);
    expect(doc.lamport).toBe(3);
    expect(ops.every((o) => o.id.site === "a")).toBe(true);
  });

  it("deletes leave tombstones and hide the text", () => {
    const doc = new RGA("a");
    doc.insert(0, "hello");
    const ops = doc.delete(1, 3); // remove "ell"
    expect(doc.toString()).toBe("ho");
    expect(ops).toHaveLength(3);
    expect(ops.every((o) => o.type === "delete")).toBe(true);
    // Tombstones stay in the structure.
    expect(doc.debugNodes()).toHaveLength(5);
    expect(doc.debugNodes().filter((n) => n.deleted)).toHaveLength(3);
  });

  it("indexes skip tombstones", () => {
    const doc = new RGA("a");
    doc.insert(0, "abcd");
    doc.delete(1, 2); // "ad"
    doc.insert(1, "X"); // between a and d
    expect(doc.toString()).toBe("aXd");
  });

  it("inserting after a deleted character's position still works", () => {
    const doc = new RGA("a");
    doc.insert(0, "abc");
    doc.delete(2); // "ab"
    doc.insert(2, "Z");
    expect(doc.toString()).toBe("abZ");
  });

  it("delete with count 0 does nothing", () => {
    const doc = new RGA("a");
    doc.insert(0, "x");
    expect(doc.delete(0, 0)).toEqual([]);
    expect(doc.toString()).toBe("x");
  });

  it("rejects out-of-range indexes", () => {
    const doc = new RGA("a");
    doc.insert(0, "ab");
    expect(() => doc.insert(3, "x")).toThrow(RangeError);
    expect(() => doc.insert(-1, "x")).toThrow(RangeError);
    expect(() => doc.delete(2)).toThrow(RangeError);
    expect(() => doc.delete(1, 2)).toThrow(RangeError);
    expect(doc.toString()).toBe("ab"); // nothing changed
  });

  it("rejects an empty site id", () => {
    expect(() => new RGA("")).toThrow();
  });

  it("matches a plain string under a random edit sequence", () => {
    // A simple model check: apply the same random edits to a JS string.
    let seed = 42;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const doc = new RGA("a");
    let model = "";
    for (let step = 0; step < 2000; step++) {
      if (model.length === 0 || rand(3) > 0) {
        const at = rand(model.length + 1);
        const ch = String.fromCharCode(97 + rand(26));
        doc.insert(at, ch);
        model = model.slice(0, at) + ch + model.slice(at);
      } else {
        const at = rand(model.length);
        const len = 1 + rand(Math.min(3, model.length - at));
        doc.delete(at, len);
        model = model.slice(0, at) + model.slice(at + len);
      }
      expect(doc.toString()).toBe(model);
    }
  });
});
