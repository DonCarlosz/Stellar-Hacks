#!/usr/bin/env node
// Zero-.env / zero-secrets check.
// Fails (exit 1) if any .env* file is tracked by git, or if any Stellar secret
// seed (S[A-Z2-7]{55}) or other private key / API token pattern appears in a
// tracked file or in dist/. Also fails if a .env* file exists in the working
// tree at all, since Kestrel must never have one.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const problems = [];

function git(args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

const PATTERNS = [
  { name: "Stellar secret seed", re: /\bS[A-Z2-7]{55}\b/g },
  { name: "PEM private key block", re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g },
  { name: "CoinGecko API key", re: /\bCG-[A-Za-z0-9]{20,}\b/g },
  { name: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: "OpenAI/Anthropic-style key", re: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/g },
  { name: "GitHub token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{22,}\b/g },
];

const BINARY_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".woff", ".woff2", ".ttf", ".otf", ".eot", ".pdf", ".zip", ".gz", ".mp4", ".webm"]);
const ENV_RE = /(^|\/)\.env[^/]*$/;

function isEnvName(p) {
  return path.basename(p).startsWith(".env");
}

let tracked = [];
try {
  tracked = git(["ls-files", "-z"]).split("\0").filter(Boolean);
} catch (err) {
  console.error("audit-secrets: not a git repository or git unavailable:", err.message);
  process.exit(1);
}

for (const f of tracked) {
  if (isEnvName(f) || ENV_RE.test(f)) problems.push("tracked .env* file: " + f);
}

// Untracked .env* files in the working tree (ignored by git, but still not allowed).
function walk(dir, out) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === ".git" || ent.name === "node_modules") continue;
    const full = path.join(dir, ent.name);
    if (ent.name.startsWith(".env")) out.push(path.relative(root, full));
    if (ent.isDirectory()) walk(full, out);
  }
  return out;
}
for (const f of walk(root, [])) {
  if (!tracked.includes(f)) problems.push(".env* file present in working tree: " + f);
}

function scanFile(rel, abs) {
  if (BINARY_EXT.has(path.extname(rel).toLowerCase())) return;
  let buf;
  try { buf = fs.readFileSync(abs); } catch { return; }
  if (buf.includes(0)) return; // binary
  const text = buf.toString("utf8");
  const lines = text.split(/\r?\n/);
  for (const p of PATTERNS) {
    lines.forEach((line, i) => {
      p.re.lastIndex = 0;
      if (p.re.test(line)) problems.push(p.name + " in " + rel + ":" + (i + 1));
    });
  }
}

for (const f of tracked) {
  const abs = path.join(root, f);
  if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) continue;
  scanFile(f, abs);
}

const dist = path.join(root, "dist");
if (fs.existsSync(dist)) {
  const stack = [dist];
  while (stack.length) {
    const d = stack.pop();
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) stack.push(full);
      else {
        const rel = path.relative(root, full);
        if (ent.name.startsWith(".env")) problems.push(".env* file in dist: " + rel);
        scanFile(rel, full);
      }
    }
  }
}

if (fs.existsSync(path.join(root, "render.yaml"))) {
  problems.push("render.yaml exists (Kestrel deploys on Vercel only)");
}

if (problems.length) {
  console.error("audit-secrets: FAILED (" + problems.length + " problem" + (problems.length === 1 ? "" : "s") + ")");
  for (const p of problems) console.error("  - " + p);
  process.exit(1);
}

console.log("audit-secrets: clean. Scanned " + tracked.length + " tracked files" + (fs.existsSync(dist) ? " plus dist/" : "") + ". No .env* files, no secret seeds, no private keys or tokens.");
process.exit(0);
