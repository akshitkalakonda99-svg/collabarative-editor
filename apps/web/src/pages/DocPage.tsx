import { useEffect, useState } from "react";
import { api, type Role } from "../api";
import { Editor } from "../collab/Editor";
import { Preview } from "./Preview";
import { SharePanel } from "./SharePanel";
import { navigate } from "../router";

export function DocPage({ docId }: { docId: string }) {
  const [text, setText] = useState("");
  const [showPreview, setShowPreview] = useState(true);
  const [showShare, setShowShare] = useState(false);
  const [title, setTitle] = useState("");
  const [role, setRole] = useState<Role | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    api.getDoc(docId).then(
      ({ doc }) => {
        setTitle(doc.title);
        setRole(doc.role);
      },
      () => setMissing(true),
    );
  }, [docId]);

  if (missing) {
    return (
      <main className="docs">
        <h1>Document not found</h1>
        <p>It may have been deleted, or it hasn't been shared with you.</p>
        <a href="/" onClick={(e) => (e.preventDefault(), navigate("/"))}>← Your documents</a>
      </main>
    );
  }

  const saveTitle = () => {
    if (title.trim()) void api.renameDoc(docId, title.trim());
  };

  return (
    <div className="doc-page">
      <header className="doc-header">
        <a href="/" onClick={(e) => (e.preventDefault(), navigate("/"))}>← Documents</a>
        <input
          className="doc-title"
          value={title}
          disabled={role === "viewer"}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={saveTitle}
          onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
          aria-label="Document title"
        />
        <label className="toggle">
          <input type="checkbox" checked={showPreview} onChange={(e) => setShowPreview(e.target.checked)} /> Preview
        </label>
        <button className="secondary" onClick={() => setShowShare(!showShare)}>Share</button>
      </header>
      {showShare && <SharePanel docId={docId} isOwner={role === "owner"} />}
      <div className={`panes ${showPreview ? "split" : ""}`}>
        <Editor docId={docId} onText={setText} />
        {showPreview && <Preview text={text} />}
      </div>
    </div>
  );
}
