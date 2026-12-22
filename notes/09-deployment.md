# 09. Deployment: one image, one database

Files: `Dockerfile`, `.dockerignore`, `docker-compose.yml`, `docs/DEPLOY.md`, `apps/server/src/config.ts`, `src/index.ts`.

## One container serves everything

In production, the Node server serves three things from one origin (one URL):
1. the built React app (static files from `apps/web/dist`, with every unknown path returning `index.html` so the front-end router works),
2. the REST API under `/api`,
3. the WebSocket under `/ws`.

**Same origin** matters: the session cookie is sent to the API and the WebSocket without any cross-origin (CORS) setup, and `SameSite=Lax` keeps working.

## The Dockerfile, line by line

**Multi-stage build**: two images in one file.
- The **build stage** installs every dependency (React, Vite, TypeScript...) and builds the web app.
- The **runtime stage** starts fresh, installs **only the server's production dependencies**, copies the server source and the built web files. Vite, React and Playwright never reach production, so the image is smaller and has less attack surface.

Details that come up in interviews:
- **Copy `package.json` files before the source**: Docker caches each step, so `npm ci` reruns only when dependencies change, not on every code edit.
- **`USER node`**: the process doesn't run as root inside the container.
- **`CMD ["node", ...]` not `npm start`**: npm doesn't pass `SIGTERM` on to the app. Running node directly means a deploy's stop signal reaches our graceful-shutdown code (chapter 05), so open documents save their snapshots before the old container dies.
- **`HEALTHCHECK`**: the platform calls `/api/health` to know the app is up.
- **TypeScript at runtime with `tsx`**: the server runs its `.ts` files directly, so there's no separate compile output to keep in sync with the shared packages. It costs a little startup time.

## Configuration through environment variables

Everything that differs between laptop and production comes from environment variables, validated by zod at startup (`config.ts`). The server refuses to start in production without `ALLOWED_ORIGINS`, because the Origin checks (chapter 06) would otherwise allow any site. Secrets (`DATABASE_URL`) never go in the repository; `.env` is git-ignored and `.env.example` documents the names.

## Migrations on startup

The server runs pending migrations before listening. The advisory lock in the runner (chapter 05) means two instances starting together can't both migrate.

## CI checks the image too

A CI job builds the image, starts it next to a Postgres container, and checks `/api/health` and the home page. A broken Dockerfile fails CI before it reaches a deploy.

## Running the production image locally

`docker compose --profile app up --build` runs the exact production image with a local Postgres on http://localhost:3001. Production marks cookies `Secure` (HTTPS only), so the compose file sets `INSECURE_COOKIES=1` for plain-http localhost; it's never set in a real deployment.

## Scaling beyond one server (what you'd say if asked)

Right now each document's Room lives in one process's memory, so the app runs as **one instance**. To run several:
1. **Route each document to one instance** (sticky routing by document id), or
2. **Fan out through Redis pub/sub**: every instance publishes accepted batches on a channel per document and forwards what it receives to its own sockets. Sequence numbers would then need to come from the database (or a single writer per document) instead of in-memory counters.

The login rate limiter would move to Redis as well, since in-memory counts don't add up across instances.

## Interview questions
1. **How is it deployed?** One Docker image serving the static app, API and WebSocket from one origin; managed Postgres; config via environment variables.
2. **Why a multi-stage Dockerfile?** Build tools stay out of the runtime image: smaller and safer.
3. **Why run node directly instead of npm start?** So SIGTERM reaches the app and it shuts down gracefully, saving open documents.
4. **How would you scale to many servers?** Sticky routing by document, or Redis pub/sub to fan out batches, with sequence numbers from the database.
5. **How are secrets handled?** Environment variables set on the host; nothing secret in the repo.

## Check yourself
1. What breaks if the web app and the API are served from different domains?
2. Why does the runtime stage install dependencies again instead of copying `node_modules` from the build stage?
3. Why can't you just set "instances: 3" on the host today?
