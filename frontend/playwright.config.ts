import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./responsive-tests",
  timeout: 90_000,
  workers: process.env.CI ? 2 : 1,
  fullyParallel: !!process.env.CI,
  reporter: [
    [process.env.CI ? "dot" : "list"],
    ["./responsive-tests/cleanup-reporter.ts"],
  ],
  use: {
    baseURL: "http://127.0.0.1:5173",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "firefox", use: { browserName: "firefox" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
  webServer: {
    command: process.env.CI
      ? "npm run preview -- --mode responsive --host 127.0.0.1 --port 5173 --strictPort"
      : "npm run dev -- --mode responsive --host 127.0.0.1",
    url: "http://127.0.0.1:5173",
    reuseExistingServer: !process.env.CI,
  },
});
