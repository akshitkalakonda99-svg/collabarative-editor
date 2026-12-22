# Deploying the editor

The app ships as **one Docker image** (React app + API + WebSocket server) plus a **managed PostgreSQL** database. Any host that runs a Docker image and allows WebSockets works. Below: Render for the app and Neon for the database, because both have had free tiers that fit a portfolio project.

> Hosting plans and free tiers change. Check each provider's current pricing page before you sign up; nothing here creates an account or costs money by itself.

## What the server needs

| Variable | Example | Notes |
|---|---|---|
| `DATABASE_URL` | `postgres://user:pass@host/db?sslmode=require` | Required. Managed Postgres needs `sslmode=require`. |
| `ALLOWED_ORIGINS` | `https://collab-editor.onrender.com` | Required in production: your app's public URL, no trailing slash. |
| `NODE_ENV` | `production` | Set by the Dockerfile. Turns on Secure cookies. |
| `PORT` | `3001` | Set by the Dockerfile; most hosts detect it, Render lets you set it. |
| `SNAPSHOT_EVERY`, `BCRYPT_COST` | `500`, `12` | Optional. |

Migrations run automatically on startup.

## 1. Try the production image on your laptop first

With Docker Desktop running:
```
docker compose --profile app up --build
```
Open http://localhost:3001. This is the same image you'll deploy, with a local Postgres next to it. (`INSECURE_COOKIES=1` in docker-compose.yml lets the Secure-cookie build work over plain http on localhost; never set it on a real deployment.)

## 2. Create the database (Neon)

1. Sign up at neon.tech and create a project (pick the region closest to where you'll host the app).
2. Copy the connection string. It looks like `postgresql://user:password@ep-xxx.region.aws.neon.tech/neondb?sslmode=require`.
3. Keep it private: it's the password to your database.

## 3. Deploy the app (Render)

1. Sign up at render.com with GitHub and allow it to read your `collabarative-editor` repository (or whatever you renamed it to).
2. **New → Web Service**, pick the repository.
3. Runtime: **Docker** (Render finds the Dockerfile at the root).
4. Environment variables:
   - `DATABASE_URL` = the Neon connection string
   - `ALLOWED_ORIGINS` = the URL Render shows for the service, e.g. `https://collab-editor-xxxx.onrender.com` (you can add it right after the first deploy, then redeploy)
   - `PORT` = `3001`
5. Health check path: `/api/health`.
6. Create the service and watch the logs for `applied migrations` and `collab server listening`.
7. Open the URL, sign up, create a document, open it in a private window with a second account, share, and type in both.

### Things to know
- On free plans the service may **sleep when idle** and take a while to wake on the first request. Fine for a demo; mention it if an interviewer opens the link.
- The server runs as **one instance**. Rooms live in that process's memory, so don't scale it to several instances without the Redis pub/sub change described in the notes (chapter 09).
- Every push to `main` can redeploy automatically (Render's auto-deploy setting). CI runs on the same push; consider turning auto-deploy on only after CI is green.

## Alternative: Fly.io

`fly launch` detects the Dockerfile. Set secrets with `fly secrets set DATABASE_URL=... ALLOWED_ORIGINS=https://<app>.fly.dev`, keep one machine (`fly scale count 1`), and use the same health check path. Fly can also host Postgres, or point it at Neon.

## After deploying
- Put the live URL at the top of the README and on your resume.
- Record a 20-second GIF of two windows editing together for the README.
