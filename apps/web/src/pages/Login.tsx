import { useState } from "react";
import { api, type User } from "../api";

export function Login({ onLogin }: { onLogin: (u: User) => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { user } = mode === "login" ? await api.login(email, password) : await api.signup(email, password, name);
      onLogin(user);
    } catch (err) {
      const e = err as Error & { status?: number };
      // A brand-new database has no accounts, so "Log in" can't work until you sign up.
      setError(mode === "login" && e.status === 401 ? `${e.message}. New here? Sign up first.` : e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth">
      <h1>Collab Editor</h1>
      <p>{mode === "login" ? "Log in to your documents." : "Create an account to start writing together."}</p>
      <form onSubmit={submit}>
        {mode === "signup" && (
          <input placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} required autoComplete="name" />
        )}
        <input type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
        <input
          type="password"
          placeholder="Password (8+ characters)"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={mode === "signup" ? 8 : undefined}
          autoComplete={mode === "login" ? "current-password" : "new-password"}
        />
        {error && <div className="form-error">{error}</div>}
        <button type="submit" disabled={busy}>{mode === "login" ? "Log in" : "Sign up"}</button>
      </form>
      <p className="muted">
        {mode === "login" ? "No account? " : "Already have one? "}
        <a href="#" onClick={(e) => (e.preventDefault(), setMode(mode === "login" ? "signup" : "login"), setError(null))}>
          {mode === "login" ? "Sign up" : "Log in"}
        </a>
      </p>
    </main>
  );
}
