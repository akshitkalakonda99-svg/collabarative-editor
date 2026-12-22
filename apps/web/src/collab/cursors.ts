/**
 * Remote cursors and selections as CodeMirror decorations.
 * Positions come from client.peerCursors(), which converts each peer's CRDT
 * anchors to indexes in the current text, so cursors follow the text as it changes.
 */
import { StateEffect, StateField, type Extension, type Range } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import type { RemotePeer } from "@collab/client";

export interface PeerCursor {
  peer: RemotePeer;
  anchor: number;
  head: number;
}

export const setPeerCursors = StateEffect.define<PeerCursor[]>();

class CaretWidget extends WidgetType {
  constructor(readonly name: string, readonly color: string) {
    super();
  }
  override eq(other: CaretWidget) {
    return other.name === this.name && other.color === this.color;
  }
  toDOM() {
    const caret = document.createElement("span");
    caret.className = "remote-caret";
    caret.style.borderColor = this.color;
    const label = document.createElement("span");
    label.className = "remote-caret-label";
    label.style.background = this.color;
    label.textContent = this.name;
    caret.appendChild(label);
    return caret;
  }
  override ignoreEvent() {
    return true;
  }
}

function build(cursors: PeerCursor[], docLength: number): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  for (const { peer, anchor, head } of cursors) {
    const a = Math.min(anchor, docLength);
    const h = Math.min(head, docLength);
    const from = Math.min(a, h);
    const to = Math.max(a, h);
    if (from < to) {
      ranges.push(
        Decoration.mark({ attributes: { style: `background-color: ${peer.color}33` } }).range(from, to),
      );
    }
    ranges.push(Decoration.widget({ widget: new CaretWidget(peer.name, peer.color), side: 1 }).range(h));
  }
  return Decoration.set(ranges, true);
}

export function peerCursors(): Extension {
  return StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(value, tr) {
      for (const e of tr.effects) if (e.is(setPeerCursors)) return build(e.value, tr.state.doc.length);
      return value.map(tr.changes);
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}
