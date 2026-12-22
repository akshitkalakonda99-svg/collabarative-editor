# 06. Accounts, sessions, sharing, and securing the WebSocket

Code: `apps/server/migrations/002_auth_documents.sql`, `src/auth/`, `src/access.ts`, `src/routes/`, `src/app.ts`; web: `src/api.ts`, `pages/Login.tsx`, `DocList.tsx`, `SharePanel.tsx`. Tests: `apps/server/test/auth.test.ts`.

## The data

```sql
users       (id, email, password_hash, display_name)     unique on lower(email)
sessions    (token_hash, user_id, expires_at)
documents   (id, owner_id, title, created_at, updated_at)
doc_members (doc_id, user_id, role)   role in ('owner','editor','viewer')
```

`doc_ops` and `doc_snapshots` now have foreign keys to `documents ... ON DELETE CASCADE`: delete a document and its content goes with it, enforced by the database.

## Passwords: bcrypt

Never store passwords. Store a **bcrypt hash**:
- **Slow on purpose** (cost 12 ≈ 200 ms per check): fine for one login, ruinous for an attacker trying billions of guesses from a stolen database.
- **Salted**: a random salt is built into each hash, so two people with the same password get different hashes, and precomputed tables don't work.

We use `bcryptjs` (pure JavaScript) instead of the native `bcrypt` package so `npm install` never needs a C compiler. It's slower, which is fine at our scale.

## Don't leak which emails exist

Login returns the same error ("Wrong email or password") whether the email is unknown or the password is wrong, and it runs a bcrypt comparison against a dummy hash when there's no such user, so the **response time** doesn't give it away either.

## Sessions, not JWTs (decision D10)

On login the server creates a random 256-bit token, puts it in a cookie, and stores **only its SHA-256 hash** in `sessions`. On each request it hashes the cookie and looks it up.

- **Revocable**: logout deletes the row; the old cookie stops working immediately (a test replays it to prove this). With a JWT, the token stays valid until it expires unless you build a blocklist, which is a session table again.
- **Hashed at rest**: someone who steals a database dump can't use it to log in.

### The cookie flags matter
- `HttpOnly`: JavaScript can't read it, so even an XSS bug can't steal the session.
- `SameSite=Lax`: the browser won't attach it to cross-site POST/PATCH/DELETE requests, which blocks **CSRF** (a malicious site making your browser act on your behalf).
- `Secure` (in production): only sent over HTTPS.

On top of SameSite, state-changing requests are rejected if their `Origin` header isn't ours (defence in depth).

## Authorisation: roles per document

Three roles: **owner** (everything, including sharing and deleting), **editor** (edit text and title), **viewer** (read only).

Rules enforced on the server:
- Every document route looks up the caller's role first. If they have none, the answer is **404, not 403**, so the API doesn't even confirm the document exists.
- Only the owner can share, unshare or delete.
- Viewers' ops are rejected by the room (`read_only`). The UI also makes their editor read-only, but **the client is never trusted**: a test sends ops from a raw socket as a viewer and checks the server refuses.

## Securing the WebSocket

A WebSocket starts as an HTTP request, and the browser sends cookies with it automatically. So:
1. **Origin check** on the upgrade request: browsers always send `Origin` on WebSockets. Without this check, any website could open a socket to our server *with the visitor's cookie* (cross-site WebSocket hijacking).
2. **Authenticate** from the session cookie. No valid session → close code `4401`.
3. On `hello`, look up the role for that document. None → `4403`.

The client treats 44xx close codes as final (no reconnect loop).

### Revoking access live
When the owner removes someone, their open socket in that document is closed with `4403` immediately, not on their next reconnect. When a role changes, their socket is closed with a normal code so the client reconnects and picks up the new role. Deleting a document closes everyone with `4404`.

## Rate limiting

Login and signup allow 10 attempts per minute per IP (a small in-memory fixed-window counter). It slows password guessing. With several servers the counter would need to be shared (Redis).

## The web app

- `App.tsx` asks `/api/auth/me` on load. Logged out → login/signup screen; after login, the same URL renders, so a shared document link works.
- Document list with role and owner, create and delete.
- Document page with an editable title and a **Share** panel (owner adds people by email as editor or viewer, removes them).

## Tests (16 new)

Cookie flags; case-insensitive duplicate emails; bad input; same error for unknown email and wrong password; logout kills the session server-side; tokens stored hashed; documents invisible to non-members (404); WebSocket refuses missing sessions (4401) and non-members; editor edits reach a viewer; **raw viewer ops rejected**; only owners share; removing a member cuts their live socket (4403); deleting a document disconnects everyone and cascades its content; rename permissions; login rate limiting; WebSocket and POST origin checks.

## Interview questions
1. **How are passwords stored?** bcrypt with cost 12: slow and salted.
2. **Sessions or JWT, and why?** Server-side sessions: instant revocation, token hashed at rest, cookie sent automatically on the WebSocket upgrade.
3. **How do you prevent CSRF?** SameSite=Lax cookies, plus an Origin check on state-changing requests.
4. **How is the WebSocket authenticated?** Cookie on the upgrade request, Origin check, then a role check on `hello`.
5. **What's cross-site WebSocket hijacking?** Another site opening a socket to your server using the victim's cookies. Stopped by checking Origin.
6. **Why 404 instead of 403 for documents you can't access?** Don't confirm the document exists.
7. **If you remove someone from a doc while they're typing?** Their socket is closed immediately; further edits never reach the server.
8. **Why doesn't login say "no such email"?** User enumeration. Same message, same timing.

## Check yourself
1. What exactly would an attacker get from a stolen copy of the `sessions` table?
2. Why must the server check roles even though the UI hides the editor for viewers?
3. What does `HttpOnly` protect against, and what doesn't it protect against?
