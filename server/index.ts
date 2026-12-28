import path from "node:path";
import { createApp } from "./app.ts";

// Run from the project root (npm scripts, Dockerfile WORKDIR) so the built client sits in ./dist.
const staticDir = path.resolve(process.env.STATIC_DIR ?? "dist");
const port = Number(process.env.PORT ?? 8080);
const host = process.env.HOST ?? "0.0.0.0";

const app = createApp({ staticDir });
app.server.listen(port, host, () => console.log(`Lobby listening on http://${host}:${port}`));

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => void app.close().then(() => process.exit(0)));
}
