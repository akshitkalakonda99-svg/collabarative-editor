import { usePath } from "./router";
import { Home } from "./pages/Home";
import { DocPage } from "./pages/DocPage";

export function App() {
  const path = usePath();
  const doc = path.match(/^\/d\/([^/]+)$/);
  if (doc) return <DocPage key={doc[1]} docId={decodeURIComponent(doc[1]!)} />;
  return <Home />;
}
