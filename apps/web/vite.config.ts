import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In development the React app runs on :5173 and the API/WebSocket server on
// :3001. The proxy makes them look like one origin, so cookies and the
// WebSocket work exactly as they do in production (where one server serves both).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:3001",
      "/ws": { target: "ws://localhost:3001", ws: true },
    },
  },
  build: { outDir: "dist", sourcemap: true },
});
