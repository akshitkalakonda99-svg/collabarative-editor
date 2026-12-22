/** Turn a Postgres connection error into a message that says what to do. */
export function explainDbError(err: unknown, url: string): string {
  const e = err as { code?: string; message?: string };
  const where = safeUrl(url);
  switch (e.code) {
    case "ECONNREFUSED":
      return `Nothing is listening at ${where}. Start PostgreSQL with "docker compose up -d" (in the project folder) and check "docker compose ps" shows it as healthy.`;
    case "ENOTFOUND":
      return `The database host in DATABASE_URL (${where}) doesn't exist. Check apps/server/.env.`;
    case "28P01":
      return `PostgreSQL at ${where} rejected the password. If you have another PostgreSQL on your Mac (for example from Homebrew or Postgres.app) using port 5432, the app is talking to that one instead of the Docker one. Stop it (brew services stop postgresql) and run "docker compose up -d" again.`;
    case "28000":
      return `PostgreSQL at ${where} has no user with that name (${e.message}). This usually means another PostgreSQL on your Mac (Homebrew or Postgres.app) is using port 5432 instead of the Docker one. Stop it (brew services stop postgresql) and run "docker compose up -d" again.`;
    case "3D000":
      return `The database in DATABASE_URL doesn't exist on ${where} (${e.message}). With the provided docker-compose.yml it's called "collab".`;
    default:
      return `Couldn't use PostgreSQL at ${where}: ${e.message ?? String(err)}`;
  }
}

/** The URL without the password, safe to print. */
function safeUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.password) u.password = "****";
    return u.toString();
  } catch {
    return "(unreadable DATABASE_URL)";
  }
}
