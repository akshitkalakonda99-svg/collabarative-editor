import { useEffect, useState } from "react";
import { api, type User } from "./api";
import { usePath } from "./router";
import { Login } from "./pages/Login";
import { DocList } from "./pages/DocList";
import { DocPage } from "./pages/DocPage";

export function App() {
  const path = usePath();
  const [user, setUser] = useState<User | null | undefined>(undefined); // undefined = still checking

  useEffect(() => {
    api.me().then((r) => setUser(r.user), () => setUser(null));
  }, []);

  if (user === undefined) return null;
  // Not logged in: show login; after logging in, the same URL renders (e.g. a shared document link).
  if (user === null) return <Login onLogin={setUser} />;

  const doc = path.match(/^\/d\/([^/]+)$/);
  if (doc) return <DocPage key={doc[1]} docId={decodeURIComponent(doc[1]!)} />;
  return <DocList user={user} onLogout={() => api.logout().then(() => setUser(null))} />;
}
