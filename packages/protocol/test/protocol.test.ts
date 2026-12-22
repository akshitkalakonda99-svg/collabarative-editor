import { describe, expect, it } from "vitest";
import { LIMITS, parseClientMessage, parseServerMessage } from "../src/index.js";

const insert = { type: "insert", id: { counter: 1, site: "a" }, after: null, value: "x" };

describe("client message validation", () => {
  it("accepts a valid hello and ops batch", () => {
    expect(parseClientMessage(JSON.stringify({ t: "hello", docId: "d1", site: "abc", lastSeq: 0 }))).not.toBeNull();
    expect(parseClientMessage(JSON.stringify({ t: "ops", batchId: "b1", ops: [insert] }))).not.toBeNull();
  });

  it("rejects bad JSON and unknown types", () => {
    expect(parseClientMessage("{not json")).toBeNull();
    expect(parseClientMessage(JSON.stringify({ t: "nope" }))).toBeNull();
  });

  it("rejects multi-character inserts and bad ids", () => {
    const bad = [
      { ...insert, value: "xy" },
      { ...insert, value: "" },
      { ...insert, id: { counter: 0, site: "a" } },
      { ...insert, id: { counter: 1.5, site: "a" } },
      { ...insert, id: { counter: 1, site: "has space" } },
      { ...insert, id: { counter: 1, site: "x".repeat(LIMITS.maxSiteLength + 1) } },
    ];
    for (const op of bad) {
      expect(parseClientMessage(JSON.stringify({ t: "ops", batchId: "b", ops: [op] }))).toBeNull();
    }
  });

  it("rejects empty and oversized batches", () => {
    expect(parseClientMessage(JSON.stringify({ t: "ops", batchId: "b", ops: [] }))).toBeNull();
    const many = Array.from({ length: LIMITS.maxOpsPerBatch + 1 }, (_, i) => ({ ...insert, id: { counter: i + 1, site: "a" } }));
    expect(parseClientMessage(JSON.stringify({ t: "ops", batchId: "b", ops: many }))).toBeNull();
  });

  it("rejects a negative lastSeq", () => {
    expect(parseClientMessage(JSON.stringify({ t: "hello", docId: "d", site: "a", lastSeq: -1 }))).toBeNull();
  });
});

describe("server message validation", () => {
  it("accepts a sync with a snapshot", () => {
    const msg = { t: "sync", seq: 3, snapshot: [insert], batches: [], clientId: "c1", role: "editor" };
    expect(parseServerMessage(JSON.stringify(msg))).toEqual(msg);
  });

  it("rejects an unknown role", () => {
    const msg = { t: "sync", seq: 3, snapshot: null, batches: [], clientId: "c1", role: "admin" };
    expect(parseServerMessage(JSON.stringify(msg))).toBeNull();
  });
});
