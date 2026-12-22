/** Small fetch wrapper: JSON in, JSON out, cookies sent automatically (same origin). */
export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : {},
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    credentials: "same-origin",
  });
  const isJson = res.headers.get("content-type")?.includes("json") ?? false;
  const data = isJson ? await res.json() : {};
  if (!res.ok) {
    // A non-JSON error means our server didn't answer at all (in development,
    // Vite's proxy replies 502 when the server isn't running or has crashed).
    if (!isJson) {
      throw new ApiError(res.status, "Can't reach the server. Check the terminal running npm run dev for an error, or run npm run doctor.");
    }
    throw new ApiError(res.status, (data as { error?: string }).error ?? `request failed (${res.status})`);
  }
  return data as T;
}

export interface User {
  id: string;
  name: string;
  email?: string;
}
export type Role = "owner" | "editor" | "viewer";
export interface DocSummary {
  id: string;
  title: string;
  role: Role;
  updatedAt: string;
  ownerName: string;
}
export interface Member {
  userId: string;
  name: string;
  email: string;
  role: Role;
}

export const api = {
  me: () => call<{ user: User }>("GET", "/auth/me"),
  signup: (email: string, password: string, name: string) => call<{ user: User }>("POST", "/auth/signup", { email, password, name }),
  login: (email: string, password: string) => call<{ user: User }>("POST", "/auth/login", { email, password }),
  logout: () => call<{ ok: true }>("POST", "/auth/logout", {}),
  listDocs: () => call<{ docs: DocSummary[] }>("GET", "/docs"),
  createDoc: (title: string) => call<{ doc: { id: string } }>("POST", "/docs", { title }),
  getDoc: (id: string) => call<{ doc: { id: string; title: string; role: Role } }>("GET", `/docs/${encodeURIComponent(id)}`),
  renameDoc: (id: string, title: string) => call("PATCH", `/docs/${encodeURIComponent(id)}`, { title }),
  deleteDoc: (id: string) => call("DELETE", `/docs/${encodeURIComponent(id)}`),
  members: (id: string) => call<{ members: Member[] }>("GET", `/docs/${encodeURIComponent(id)}/members`),
  share: (id: string, email: string, role: "editor" | "viewer") => call("POST", `/docs/${encodeURIComponent(id)}/members`, { email, role }),
  unshare: (id: string, userId: string) => call("DELETE", `/docs/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`),
};
