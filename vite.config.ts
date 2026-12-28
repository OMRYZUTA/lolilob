import { defineConfig } from "vite";

export default defineConfig({
  root: "client",
  build: { outDir: "../dist", emptyOutDir: true, chunkSizeWarningLimit: 800 },
  server: { host: true, proxy: { "/ws": { target: "ws://localhost:8080", ws: true } } },
});
