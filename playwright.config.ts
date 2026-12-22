import { defineConfig, devices } from "@playwright/test";

// End-to-end tests: real browsers against the real server and a real database.
// Needs PostgreSQL (DATABASE_URL) and a built web app (npm run build).
const port = 3001;

export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  use: { baseURL: `http://localhost:${port}`, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm run start -w @collab/server",
    url: `http://localhost:${port}/api/health`,
    reuseExistingServer: !process.env.CI,
    env: {
      PORT: String(port),
      DATABASE_URL: process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/collab_e2e",
      STATIC_DIR: "../web/dist",
      ALLOWED_ORIGINS: `http://localhost:${port}`,
      BCRYPT_COST: "4",
    },
  },
});
