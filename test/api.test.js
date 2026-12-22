import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import health from "../api/health.js";
import toml from "../api/toml.js";
import blocklist from "../api/blocklist.js";
import { normalizeDomain, isPrivateAddress } from "../server/lib/safeFetch.js";
import { parseStellarToml } from "../server/lib/tomlParse.js";
import { createApp } from "../server/dev-server.js";

/** Minimal mock of a Vercel/Node response object. */
function mockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: "",
    headersSent: false,
    writableEnded: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = String(v); },
    getHeader(k) { return this.headers[k.toLowerCase()]; },
    end(b) { if (b !== undefined) this.body += b; this.writableEnded = true; this.headersSent = true; },
    json() { return this.body ? JSON.parse(this.body) : null; },
  };
  return res;
}

async function call(handler, { method = "GET", query = {}, url = "/" } = {}) {
  const res = mockRes();
  await handler({ method, query, url }, res);
  return res;
}

test("health: 200 with contract shape and no-store", async () => {
  const res = await call(health);
  assert.equal(res.statusCode, 200);
  const b = res.json();
  assert.equal(b.ok, true);
  assert.equal(b.service, "kestrel");
  assert.equal(b.runtime, process.env.VERCEL ? "vercel" : "local");
  assert.deepEqual(b.networks, ["mainnet", "testnet"]);
  assert.equal(res.getHeader("cache-control"), "no-store");
  assert.match(res.getHeader("content-type"), /application\/json/);
  assert.equal(res.getHeader("x-content-type-options"), "nosniff");
});

for (const [name, handler] of [["health", health], ["toml", toml], ["blocklist", blocklist]]) {
  test(name + ": non-GET returns 405 with Allow header", async () => {
    for (const method of ["POST", "PUT", "DELETE"]) {
      const res = await call(handler, { method, query: { domain: "centre.io" } });
      assert.equal(res.statusCode, 405);
      assert.equal(res.getHeader("allow"), "GET, HEAD");
      assert.equal(res.json().error.code, "METHOD_NOT_ALLOWED");
    }
  });
  test(name + ": HEAD returns headers without body", async () => {
    const res = await call(handler, { method: "HEAD", query: name === "toml" ? {} : {} });
    assert.equal(res.body, "");
  });
}

test("toml: missing domain returns 400 INVALID_DOMAIN", async () => {
  const res = await call(toml);
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.code, "INVALID_DOMAIN");
  assert.equal(res.getHeader("cache-control"), "no-store");
});

test("toml: invalid domains return 400 INVALID_DOMAIN", async () => {
  for (const domain of ["localhost", "https://centre.io", "centre.io/path", "a b.com", "user@example.com", "example.com:443", "-bad.com", ""]) {
    const res = await call(toml, { query: { domain } });
    assert.equal(res.statusCode, 400, "expected 400 for " + JSON.stringify(domain));
    assert.equal(res.json().error.code, "INVALID_DOMAIN");
  }
});

test("toml: domain normalization", () => {
  assert.equal(normalizeDomain("  Centre.IO. ").domain, "centre.io");
  assert.equal(normalizeDomain("xn--fsq.example").ok, true);
  assert.equal(normalizeDomain("bücher.example").domain, "xn--bcher-kva.example");
});

test("toml: private IP literal returns 200 found:false BLOCKED", async () => {
  for (const domain of ["10.255.255.1", "127.0.0.1", "192.168.1.1", "169.254.169.254"]) {
    const started = Date.now();
    const res = await call(toml, { query: { domain } });
    assert.equal(res.statusCode, 200, domain);
    const b = res.json();
    assert.equal(b.found, false, domain);
    assert.equal(b.reason, "BLOCKED", domain);
    assert.ok(Date.now() - started < 4000);
  }
});

test("SSRF guard: private, loopback, link-local and reserved ranges", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.0.1", "169.254.1.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"]) {
    assert.equal(isPrivateAddress(ip), false, ip);
  }
});

test("toml: unresolvable domain returns 200 found:false FETCH_ERROR", async () => {
  const res = await call(toml, { query: { domain: "kestrel-does-not-exist.invalid" } });
  assert.equal(res.statusCode, 200);
  const b = res.json();
  assert.equal(b.found, false);
  assert.equal(b.reason, "FETCH_ERROR");
  assert.deepEqual(b.currencies, []);
});

test("toml parser: CURRENCIES and DOCUMENTATION ORG_NAME", () => {
  const text = [
    'ORG_NAME="outside"',
    "[DOCUMENTATION]",
    'ORG_NAME="Circle" # comment',
    "[[CURRENCIES]]",
    'code="USDC"',
    "issuer='GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN'",
    'desc="has # hash"',
    "[[CURRENCIES]]",
    "code = EURC",
    "issuer = GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  ].join("\n");
  const p = parseStellarToml(text);
  assert.equal(p.orgName, "Circle");
  assert.equal(p.currencies.length, 2);
  assert.deepEqual(p.currencies[0], { code: "USDC", issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN" });
  assert.equal(p.currencies[1].code, "EURC");
  assert.equal(p.looksLikeToml, true);
  assert.equal(parseStellarToml("<!doctype html><html><body>nope</body></html>").looksLikeToml, false);
});

test("blocklist: 200 with CDN cache header (live StellarExpert)", async (t) => {
  const res = await call(blocklist);
  if (res.statusCode === 502) {
    t.skip("StellarExpert unreachable from this environment");
    return;
  }
  assert.equal(res.statusCode, 200);
  assert.equal(res.getHeader("cache-control"), "s-maxage=3600, stale-while-revalidate=86400");
  const b = res.json();
  assert.equal(b.ok, true);
  assert.ok(b.count > 0);
  assert.equal(b.count, b.domains.length);
  assert.ok(b.domains.every((d) => d === d.toLowerCase()));
});

let server;
let base;
before(async () => {
  server = http.createServer(createApp());
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = "http://127.0.0.1:" + server.address().port;
});
after(async () => {
  await new Promise((r) => server.close(r));
});

test("dev server: mounts the same handlers", async () => {
  const h = await fetch(base + "/api/health");
  assert.equal(h.status, 200);
  assert.equal((await h.json()).service, "kestrel");
  const t = await fetch(base + "/api/toml");
  assert.equal(t.status, 400);
  const p = await fetch(base + "/api/health", { method: "POST" });
  assert.equal(p.status, 405);
});

test("dev server: unknown /api/* returns 404 JSON", async () => {
  const r = await fetch(base + "/api/nope");
  assert.equal(r.status, 404);
  assert.match(r.headers.get("content-type"), /application\/json/);
  assert.equal((await r.json()).error.code, "NOT_FOUND");
});
