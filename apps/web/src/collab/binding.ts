/**
 * The bridge between CodeMirror (indexes) and our CRDT client (ids).
 *
 * Local:  CodeMirror transaction -> client.insert/delete -> ops to server
 * Remote: client.onRemoteChange(TextChange[]) -> one CodeMirror transaction
 *
 * Remote transactions are tagged with an annotation so the update listener
 * doesn't send them back to the server as if the user had typed them.
 */
import { Annotation, ChangeSet, type ChangeSpec, type Extension, type Text } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import type { TextChange } from "@collab/crdt";
import type { CollabClient } from "@collab/client";

/** Marks a transaction as coming from another user. */
export const remoteChange = Annotation.define<boolean>();

/** Minimal interface we need from the client (makes the binding easy to test). */
export interface EditSink {
  insert(index: number, text: string): void;
  delete(index: number, length: number): void;
}

/**
 * Replay a CodeMirror ChangeSet onto the CRDT, one range at a time.
 * `iterChanges` gives positions in the OLD document; after each change the
 * CRDT's text has shifted, so we keep a running offset.
 */
export function applyLocalChanges(sink: EditSink, changes: ChangeSet): void {
  let offset = 0;
  changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    const pos = fromA + offset;
    const removed = toA - fromA;
    if (removed > 0) sink.delete(pos, removed);
    const text = inserted.toString();
    if (text.length > 0) sink.insert(pos, text);
    offset += text.length - removed;
  });
}

/**
 * Turn the CRDT's sequential TextChanges (each relative to the text after the
 * previous one) into a single CodeMirror ChangeSet, by composing them.
 */
export function remoteChangesToChangeSet(changes: readonly TextChange[], docLength: number): ChangeSet {
  let set = ChangeSet.empty(docLength);
  for (const c of changes) {
    const spec: ChangeSpec =
      c.type === "insert" ? { from: c.index, insert: c.text } : { from: c.index, to: c.index + c.length };
    set = set.compose(ChangeSet.of(spec, set.newLength));
  }
  return set;
}

/** Apply remote changes to a view, and self-heal if it ever drifts from the CRDT. */
export function applyRemoteToView(view: EditorView, changes: readonly TextChange[], expected: string): void {
  const set = remoteChangesToChangeSet(changes, view.state.doc.length);
  view.dispatch({ changes: set, annotations: remoteChange.of(true) });
  if (!sameText(view.state.doc, expected)) {
    // Should never happen; if it does, the CRDT is the source of truth.
    console.error("editor drifted from CRDT; resetting");
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: expected },
      annotations: remoteChange.of(true),
    });
  }
}

function sameText(doc: Text, expected: string): boolean {
  return doc.length === expected.length && doc.toString() === expected;
}

/**
 * CodeMirror extension: send local edits and cursor moves to the client.
 * Remote edits are applied by whoever owns the view (see Editor.tsx).
 */
export function collab(client: CollabClient): Extension {
  return [
    ViewPlugin.fromClass(
      class {
        update(update: ViewUpdate) {
          const isRemote = update.transactions.some((tr) => tr.annotation(remoteChange));
          if (update.docChanged && !isRemote) applyLocalChanges(client, update.changes);
          if (update.selectionSet || update.docChanged) {
            const sel = update.state.selection.main;
            client.setSelection(sel.anchor, sel.head);
          }
        }
      },
    ),
    EditorView.editable.of(client.role !== "viewer"),
  ];
}
