import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

const baseURL = "http://127.0.0.1:15173";

export default defineConfig({
  ...base,
  use: { ...base.use, baseURL },
  testMatch: "services-live.spec.ts",
  grep: /live Pilot/,
  webServer: [
    {
      cwd: "../AislePilot",
      command: "python -m uvicorn aislepilot.main:app --host 127.0.0.1 --port 18102",
      env: { PILOT_DATABASE_PATH: "data/processed/live-check.sqlite3" },
      url: "http://127.0.0.1:18102/healthz",
    },
    {
      cwd: "../gateway",
      command: "go run ./cmd/gateway",
      env: {
        GATEWAY_ADDR: "127.0.0.1:18190",
        GATEWAY_PILOT_URL: "http://127.0.0.1:18102",
      },
      url: "http://127.0.0.1:18190/api/pilot/healthz",
    },
    {
      command: "node --input-type=module -e \"import { preview } from 'vite'; await preview({ preview: {host:'127.0.0.1',port:15173,strictPort:true} })\"",
      env: { GATEWAY_PROXY_TARGET: "http://127.0.0.1:18190" },
      url: baseURL,
    },
  ],
});
