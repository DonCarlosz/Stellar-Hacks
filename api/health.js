import { checkMethod, sendJson } from "../server/lib/handlerAdapter.js";

export default async function handler(req, res) {
  if (!checkMethod(req, res)) return;
  sendJson(req, res, 200, {
    ok: true,
    service: "kestrel",
    version: "0.1.0",
    time: new Date().toISOString(),
    runtime: process.env.VERCEL ? "vercel" : "local",
    networks: ["mainnet", "testnet"],
  }, { "Cache-Control": "no-store" });
}
