import { useState } from "react";
import { navigate } from "../router";

/** Before login exists (Day 6): create a document or open one by id. */
export function Home() {
  const [id, setId] = useState("");
  const newDoc = () => navigate(`/d/${crypto.randomUUID().slice(0, 8)}`);
  return (
    <main className="home">
      <h1>Collab Editor</h1>
      <p>Edit a document together in real time. Share the link with someone to edit with them.</p>
      <button onClick={newDoc}>New document</button>
      <form onSubmit={(e) => (e.preventDefault(), id.trim() && navigate(`/d/${id.trim()}`))}>
        <input placeholder="Document id" value={id} onChange={(e) => setId(e.target.value)} />
        <button type="submit">Open</button>
      </form>
    </main>
  );
}
