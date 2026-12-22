import { useState } from "react";
import { Editor } from "../collab/Editor";
import { Preview } from "./Preview";
import { navigate } from "../router";

export function DocPage({ docId }: { docId: string }) {
  const [text, setText] = useState("");
  const [showPreview, setShowPreview] = useState(true);
  return (
    <div className="doc-page">
      <header className="doc-header">
        <a href="/" onClick={(e) => (e.preventDefault(), navigate("/"))}>← Documents</a>
        <span className="doc-title">{docId}</span>
        <label className="toggle">
          <input type="checkbox" checked={showPreview} onChange={(e) => setShowPreview(e.target.checked)} /> Preview
        </label>
      </header>
      <div className={`panes ${showPreview ? "split" : ""}`}>
        <Editor docId={docId} onText={setText} />
        {showPreview && <Preview text={text} />}
      </div>
    </div>
  );
}
