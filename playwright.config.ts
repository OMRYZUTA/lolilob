import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;
// Point at an already running server (for example the Docker image) instead of starting one.
const external = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: "tests/e2e",
  // Journeys open up to four pages that draw WebGL in software; on a busy machine each join takes 10-13 s,
  // so a 60 s budget timed out multi-player tests whose assertions held.
  timeout: 120_000,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: external ?? `http://127.0.0.1:${PORT}`, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // Headless Chromium needs a software GL backend for WebGL.
        launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
      },
    },
    // Safari's engine also runs every iPhone browser; the tests open a Mac-size and an iPhone-size window in it.
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
  webServer: external
    ? undefined
    : {
        command: "npm run build && node dist-server/server/index.js",
        url: `http://127.0.0.1:${PORT}/healthz`,
        env: { PORT: String(PORT), HOST: "127.0.0.1" },
        reuseExistingServer: false,
        stdout: "pipe",
        stderr: "pipe",
        timeout: 120_000,
      },
});
