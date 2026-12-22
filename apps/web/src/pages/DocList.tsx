import { useEffect, useState } from "react";
import { api, type DocSummary, type User } from "../api";
import { navigate } from "../router";

export function DocList({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [docs, setDocs] = useState<DocSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => api.listDocs().then((r) => setDocs(r.docs), (e) => setError(e.message));
  useEffect(() => void load(), []);

  async function create() {
    const { doc } = await api.createDoc("Untitled");
    navigate(`/d/${doc.id}`);
  }

  async function remove(d: DocSummary) {
    if (!confirm(`Delete "${d.title}" for everyone? This can't be undone.`)) return;
    await api.deleteDoc(d.id).catch((e) => setError(e.message));
    void load();
  }

  return (
    <main className="docs">
      <header style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <h1 style={{ flex: 1 }}>Your documents</h1>
        <span className="muted">{user.name}</span>
        <button className="secondary" onClick={onLogout}>Log out</button>
      </header>
      <button onClick={create}>New document</button>
      {error && <div className="error">{error}</div>}
      {docs === null ? (
        <p className="muted">Loading…</p>
      ) : docs.length === 0 ? (
        <p className="muted">No documents yet. Create one, or ask someone to share one with you.</p>
      ) : (
        <ul className="doc-list">
          {docs.map((d) => (
            <li key={d.id}>
              <a href={`/d/${d.id}`} onClick={(e) => (e.preventDefault(), navigate(`/d/${d.id}`))}>{d.title}</a>
              <span className="muted">
                {d.role === "owner" ? "Owner" : `${d.role} · shared by ${d.ownerName}`} · {new Date(d.updatedAt).toLocaleString()}
              </span>
              {d.role === "owner" && <button className="secondary" onClick={() => remove(d)}>Delete</button>}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
