import { useEffect, useState } from "react";

/**
 * A ten-line router: the app has three screens, so a routing library would be
 * more code to explain than it saves. Links call navigate(); the back button
 * fires popstate; both update the path React renders from.
 */
export function navigate(path: string): void {
  window.history.pushState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function usePath(): string {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  return path;
}
