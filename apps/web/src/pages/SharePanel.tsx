import { useEffect, useState } from "react";
import { api, type Member } from "../api";

/** Owners add people by email as editor or viewer, and remove them. */
export function SharePanel({ docId, isOwner }: { docId: string; isOwner: boolean }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"editor" | "viewer">("editor");
  const [error, setError] = useState<string | null>(null);

  const load = () => api.members(docId).then((r) => setMembers(r.members), (e) => setError(e.message));
  useEffect(() => void load(), [docId]);

  async function share(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.share(docId, email, role);
      setEmail("");
      void load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="share-panel">
      <h3>People with access</h3>
      <ul className="doc-list">
        {members.map((m) => (
          <li key={m.userId}>
            <span style={{ flex: 1 }}>{m.name} <span className="muted">{m.email}</span></span>
            <span className="muted">{m.role}</span>
            {isOwner && m.role !== "owner" && (
              <button className="secondary" onClick={() => api.unshare(docId, m.userId).then(load)}>Remove</button>
            )}
          </li>
        ))}
      </ul>
      {isOwner && (
        <form className="share" onSubmit={share}>
          <input type="email" placeholder="Their email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <select value={role} onChange={(e) => setRole(e.target.value as "editor" | "viewer")}>
            <option value="editor">Can edit</option>
            <option value="viewer">Can view</option>
          </select>
          <button type="submit">Share</button>
        </form>
      )}
      {error && <div className="form-error">{error}</div>}
    </div>
  );
}
