# Multi-stage build: a "build" image with every dev tool compiles the web app,
# then a small "runtime" image gets only what the server needs to run.

# ---- build ----
FROM node:22-slim AS build
WORKDIR /app
# Copy only package manifests first, so `npm ci` is cached until dependencies change.
COPY package.json package-lock.json ./
COPY packages/crdt/package.json packages/crdt/
COPY packages/protocol/package.json packages/protocol/
COPY packages/client/package.json packages/client/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build -w @collab/web

# ---- runtime ----
FROM node:22-slim AS runtime
ENV NODE_ENV=production \
    PORT=3001 \
    STATIC_DIR=/app/apps/web/dist
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/crdt/package.json packages/crdt/
COPY packages/protocol/package.json packages/protocol/
COPY packages/client/package.json packages/client/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
# Production dependencies of the server workspace only (no React, Vite, Playwright...).
RUN npm ci --omit=dev --ignore-scripts -w @collab/server && npm cache clean --force
COPY packages/crdt/src packages/crdt/src
COPY packages/protocol/src packages/protocol/src
COPY apps/server/src apps/server/src
COPY apps/server/migrations apps/server/migrations
COPY --from=build /app/apps/web/dist apps/web/dist

# Don't run as root inside the container.
USER node
WORKDIR /app/apps/server
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s \
  CMD node -e "fetch('http://localhost:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Run node directly (not via npm) so it receives SIGTERM and shuts down gracefully.
CMD ["node", "--import", "tsx", "src/index.ts"]
