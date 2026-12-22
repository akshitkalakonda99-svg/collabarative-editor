import { useEffect, useRef, useState } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { basicSetup } from "codemirror";
import { CollabClient, type RemotePeer, type SocketLike, type Status } from "@collab/client";
import type { Role } from "@collab/protocol";
import { applyRemoteToView, collab } from "./binding";
import { peerCursors, setPeerCursors } from "./cursors";

export interface EditorProps {
  docId: string;
  onText?: (text: string) => void;
}

/** WebSocket URL on the same host as the page (ws:// locally, wss:// over https). */
function socketUrl(): string {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}/ws`;
}

/**
 * Owns one CollabClient and one CodeMirror view for a document.
 * Created on mount, destroyed on unmount (leaving the page closes the socket).
 */
export function Editor({ docId, onText }: EditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<Status>("connecting");
  const [role, setRole] = useState<Role | null>(null);
  const [peers, setPeers] = useState<RemotePeer[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [unsaved, setUnsaved] = useState(0);
  const [me, setMe] = useState<string | null>(null);
  const clientRef = useRef<CollabClient | null>(null);

  useEffect(() => {
    if (!host.current) return;
    const editable = new Compartment();
    let view: EditorView | null = null;

    const client = new CollabClient({
      docId,
      createSocket: () => new WebSocket(socketUrl()) as unknown as SocketLike,
      onStatus: setStatus,
      onRole: (r) => {
        setRole(r);
        setMe(client.clientId);
        view?.dispatch({ effects: editable.reconfigure(EditorView.editable.of(r !== "viewer")) });
      },
      onRemoteChange: (changes) => {
        if (!view) return;
        applyRemoteToView(view, changes, client.text);
        refreshCursors();
        onText?.(client.text);
      },
      onPeers: (p) => {
        setPeers(p);
        refreshCursors();
      },
      onError: (code, message) => setError(errorText(code, message)),
    });

    function refreshCursors() {
      view?.dispatch({ effects: setPeerCursors.of(client.peerCursors()) });
    }

    view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: client.text,
        extensions: [
          basicSetup,
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          markdown(),
          EditorView.lineWrapping,
          editable.of(EditorView.editable.of(false)), // until the server tells us our role
          collab(client),
          peerCursors(),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) {
              onText?.(u.state.doc.toString());
              refreshCursorsSoon();
            }
          }),
        ],
      }),
    });

    let pending = false;
    function refreshCursorsSoon() {
      if (pending) return;
      pending = true;
      queueMicrotask(() => {
        pending = false;
        refreshCursors();
      });
    }

    const unsavedTimer = setInterval(() => setUnsaved(client.unconfirmedOps), 500);
    // Edits the server hasn't confirmed live only in this tab's memory.
    // Warn before the tab is closed so they aren't lost.
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (client.unconfirmedOps > 0) e.preventDefault();
    };
    window.addEventListener("beforeunload", beforeUnload);
    clientRef.current = client;
    client.connect();
    return () => {
      clearInterval(unsavedTimer);
      window.removeEventListener("beforeunload", beforeUnload);
      clientRef.current = null;
      client.destroy();
      view?.destroy();
    };
  }, [docId]);

  const others = peers.filter((p) => p.clientId !== me);

  return (
    <div className="editor-wrap">
      <div className="toolbar">
        <span className={`status status-${status}`} data-testid="status">
          {status === "connected" ? "Connected" : status === "connecting" ? "Connecting…" : "Offline: keep typing, changes will sync"}
        </span>
        {status === "offline" && !error && (
          <button className="link" onClick={() => clientRef.current?.retryNow()}>Retry now</button>
        )}
        {unsaved > 0 && <span className="unsaved">{unsaved} unsaved</span>}
        {role === "viewer" && <span className="badge">View only</span>}
        <span className="spacer" />
        <span className="peers" data-testid="peers">
          {others.map((p) => (
            <span key={p.clientId} className="peer" style={{ background: p.color }} title={p.name}>
              {p.name.slice(0, 1).toUpperCase()}
            </span>
          ))}
        </span>
      </div>
      {error && <div className="error">{error}</div>}
      <div className="editor" ref={host} data-testid="editor" />
    </div>
  );
}

function errorText(code: string, message: string): string {
  if (code === "4401") return "Please log in to open this document.";
  if (code === "4403") return "You don't have access to this document.";
  return message;
}
