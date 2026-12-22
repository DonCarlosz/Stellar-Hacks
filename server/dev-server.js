// Local Express dev server. Mounts the exact same api/*.js handlers that Vercel
// deploys as serverless functions, so local and production behave identically.
import express from "express";
import health from "../api/health.js";
import toml from "../api/toml.js";
import blocklist from "../api/blocklist.js";
import { runHandler, sendError, sendJson } from "./lib/handlerAdapter.js";

export const API_PORT = Number(process.env.PORT) || 8787;

export function createApp() {
  const app = express();
  app.disable("x-powered-by");

  const mount = (handler) => (req, res) => runHandler(handler, req, res);
  app.all("/api/health", mount(health));
  app.all("/api/toml", mount(toml));
  app.all("/api/blocklist", mount(blocklist));

  app.use("/api", (req, res) => {
    sendError(req, res, 404, "NOT_FOUND", `No API route for ${req.method} ${req.originalUrl}`);
  });

  app.use((req, res) => {
    sendJson(req, res, 404, { ok: false, error: { code: "NOT_FOUND", message: "Not found" } }, { "Cache-Control": "no-store" });
  });
  return app;
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const server = createApp().listen(API_PORT, () => {
    console.log(`[kestrel] API dev server listening on http://localhost:${API_PORT}`);
  });
  const stop = () => server.close(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
