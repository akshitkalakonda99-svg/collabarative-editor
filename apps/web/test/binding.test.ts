import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { RGA } from "@collab/crdt";
import { applyLocalChanges, remoteChangesToChangeSet } from "../src/collab/binding";

/** An EditSink backed by a real RGA, so we can compare texts. */
function rgaSink(doc: RGA) {
  return { insert: (i: number, t: string) => void doc.insert(i, t), delete: (i: number, n: number) => void doc.delete(i, n) };
}

describe("CodeMirror -> CRDT", () => {
  it("replays a multi-range transaction (e.g. multi-cursor typing)", () => {
    const doc = new RGA("a");
    doc.insert(0, "hello world");
    const state = EditorState.create({ doc: "hello world" });
    // Two cursors: replace "hello" with "HI" and insert "!" at the end, in one transaction.
    const tr = state.update({ changes: [{ from: 0, to: 5, insert: "HI" }, { from: 11, insert: "!" }] });
    applyLocalChanges(rgaSink(doc), tr.changes);
    expect(doc.toString()).toBe(tr.state.doc.toString());
    expect(doc.toString()).toBe("HI world!");
  });

  it("handles deletes and multi-line inserts", () => {
    const doc = new RGA("a");
    doc.insert(0, "line1\nline2\nline3");
    const state = EditorState.create({ doc: doc.toString() });
    const tr = state.update({ changes: [{ from: 5, to: 11 }, { from: 17, insert: "\nnew\nlines" }] });
    applyLocalChanges(rgaSink(doc), tr.changes);
    expect(doc.toString()).toBe(tr.state.doc.toString());
  });

  it("matches CodeMirror for random transactions", () => {
    let seed = 1;
    const r = (n: number) => ((seed = (seed * 16807) % 2147483647), seed % n);
    const doc = new RGA("a");
    let state = EditorState.create({ doc: "" });
    for (let step = 0; step < 300; step++) {
      const len = state.doc.length;
      const changes = [];
      let pos = 0;
      for (let k = 0; k < 1 + r(3) && pos <= len; k++) {
        const from = pos + r(Math.max(1, len - pos + 1));
        if (from > len) break;
        const to = Math.min(len, from + r(4));
        changes.push({ from, to, insert: "xyz\n".slice(0, r(5)) });
        pos = to + 1;
      }
      const tr = state.update({ changes });
      applyLocalChanges(rgaSink(doc), tr.changes);
      state = tr.state;
      expect(doc.toString()).toBe(state.doc.toString());
    }
  });
});

describe("CRDT -> CodeMirror", () => {
  it("composes sequential remote changes into one transaction", () => {
    const a = new RGA("a");
    const b = new RGA("b");
    b.applyRemote(a.insert(0, "hello"));
    let state = EditorState.create({ doc: b.toString() });
    const changes = b.applyRemote([...a.insert(5, " world"), ...a.delete(0, 1), ...a.insert(0, "J")]);
    state = state.update({ changes: remoteChangesToChangeSet(changes, state.doc.length) }).state;
    expect(state.doc.toString()).toBe(b.toString());
    expect(state.doc.toString()).toBe("Jello world");
  });

  it("keeps the local cursor in place when text is inserted before it", () => {
    const a = new RGA("a");
    const b = new RGA("b");
    b.applyRemote(a.insert(0, "world"));
    let state = EditorState.create({ doc: "world", selection: { anchor: 5 } });
    const changes = b.applyRemote(a.insert(0, "hello "));
    state = state.update({ changes: remoteChangesToChangeSet(changes, state.doc.length) }).state;
    expect(state.selection.main.head).toBe(11);
  });
});
