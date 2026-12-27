// Safe outbound fetching for /api/toml: timeouts, size caps, manual redirects
// and private/loopback/link-local/reserved address checks (SSRF guard).
import dns from "node:dns";
import net from "node:net";

export const TOML_TIMEOUT_MS = 3500;
export const MAX_BODY_BYTES = 64 * 1024;
export const MAX_REDIRECTS = 3;

const blocked = new net.BlockList();
// IPv4
blocked.addSubnet("0.0.0.0", 8, "ipv4");
blocked.addSubnet("10.0.0.0", 8, "ipv4");
blocked.addSubnet("100.64.0.0", 10, "ipv4");
blocked.addSubnet("127.0.0.0", 8, "ipv4");
blocked.addSubnet("169.254.0.0", 16, "ipv4");
blocked.addSubnet("172.16.0.0", 12, "ipv4");
blocked.addSubnet("192.0.0.0", 24, "ipv4");
blocked.addSubnet("192.0.2.0", 24, "ipv4");
blocked.addSubnet("192.168.0.0", 16, "ipv4");
blocked.addSubnet("198.51.100.0", 24, "ipv4");
blocked.addSubnet("203.0.113.0", 24, "ipv4");
blocked.addSubnet("224.0.0.0", 4, "ipv4");
blocked.addSubnet("240.0.0.0", 4, "ipv4");
// IPv6
blocked.addAddress("::", "ipv6");
blocked.addAddress("::1", "ipv6");
blocked.addSubnet("fc00::", 7, "ipv6");
blocked.addSubnet("fe80::", 10, "ipv6");
blocked.addSubnet("ff00::", 8, "ipv6");
blocked.addSubnet("64:ff9b::", 96, "ipv6");

export function isPrivateAddress(address) {
  const clean = String(address || "").split("%")[0].trim();
  const fam = net.isIP(clean);
  if (fam === 4) return blocked.check(clean, "ipv4");
  if (fam === 6) {
    const lower = clean.toLowerCase();
    // Handle compressed (::ffff:127.0.0.1) and expanded (0:0:0:0:0:ffff:127.0.0.1) IPv4-mapped IPv6
    const m = lower.match(/^(?:::|(?:0+:){5})?(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/);
    if (m) return blocked.check(m[1], "ipv4");
    const hex = lower.match(/^(?:::|(?:0+:){5})ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hex) {
      const hi = parseInt(hex[1], 16);
      const lo = parseInt(hex[2], 16);
      const v4 = [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
      return blocked.check(v4, "ipv4");
    }
    return blocked.check(clean, "ipv6");
  }
  return true;
}

export class FetchProblem extends Error {
  constructor(reason, message, extra = {}) {
    super(message || reason);
    this.reason = reason;
    Object.assign(this, extra);
  }
}

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Validate and normalize a domain query value.
 * Returns { ok: true, domain } or { ok: false, message }.
 */
export function normalizeDomain(input) {
  if (input === undefined || input === null) return { ok: false, message: "Query parameter 'domain' is required" };
  let d = String(input).trim().toLowerCase();
  if (!d) return { ok: false, message: "Query parameter 'domain' is required" };
  d = d.replace(/\.+$/, "");
  if (!d) return { ok: false, message: "Domain is empty" };
  if (/[\s/@:?#%\\\[\]]/.test(d)) {
    return { ok: false, message: "Domain must be a bare hostname without scheme, path, port or credentials" };
  }
  if (/[^\x00-\x7f]/.test(d)) {
    try {
      d = new URL("https://" + d).hostname;
    } catch {
      return { ok: false, message: "Domain is not a valid hostname" };
    }
    d = d.replace(/\.+$/, "");
    if (/[\s/@:?#%\\\[\]]/.test(d)) return { ok: false, message: "Domain must be a bare hostname" };
  }
  if (d.length > 253) return { ok: false, message: "Domain is longer than 253 characters" };
  // IP literals are syntactically accepted here; the SSRF guard then answers
  // found:false with reason BLOCKED for private/reserved addresses.
  if (net.isIP(d)) return { ok: true, domain: d, ipLiteral: true };
  const labels = d.split(".");
  if (labels.length < 2) return { ok: false, message: "Domain must contain at least one dot" };
  if (!labels.every((l) => LABEL.test(l))) return { ok: false, message: "Domain contains invalid characters" };
  if (/^\d+$/.test(labels[labels.length - 1])) return { ok: false, message: "Domain top-level label cannot be all digits" };
  return { ok: true, domain: d, ipLiteral: false };
}

function withDeadline(promise, signal) {
  if (signal.aborted) return Promise.reject(new FetchProblem("TIMEOUT", "Timed out"));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new FetchProblem("TIMEOUT", "Timed out"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (v) => { signal.removeEventListener("abort", onAbort); resolve(v); },
      (e) => { signal.removeEventListener("abort", onAbort); reject(e); },
    );
  });
}

async function assertPublicHost(hostname, signal) {
  const host = hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw new FetchProblem("BLOCKED", "Address is private or reserved");
    return;
  }
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new FetchProblem("BLOCKED", "Host is local");
  }
  let addrs;
  try {
    addrs = await withDeadline(dns.promises.lookup(host, { all: true, verbatim: true }), signal);
  } catch (err) {
    if (err instanceof FetchProblem) throw err;
    throw new FetchProblem("FETCH_ERROR", "DNS lookup failed");
  }
  if (!addrs.length) throw new FetchProblem("FETCH_ERROR", "DNS lookup returned no addresses");
  if (addrs.some((a) => isPrivateAddress(a.address))) {
    throw new FetchProblem("BLOCKED", "Host resolves to a private or reserved address");
  }
}

async function readBounded(response, signal) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await withDeadline(reader.read(), signal);
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        throw new FetchProblem("TOO_LARGE", "Body exceeds 64 KB");
      }
      chunks.push(value);
    }
  } finally {
    try { await reader.cancel(); } catch {}
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
  return new TextDecoder("utf-8", { fatal: false }).decode(buf);
}

/**
 * Fetch https://<domain>/.well-known/stellar.toml safely.
 * Resolves to { ok: true, body, httpStatus, finalUrl } or
 * { ok: false, reason, httpStatus, finalUrl }.
 * Never rejects for network problems.
 */
export async function fetchStellarToml(domain, { timeoutMs = TOML_TIMEOUT_MS } = {}) {
  const signal = AbortSignal.timeout(Math.max(1, timeoutMs));
  let url = new URL(`https://${net.isIP(domain) === 6 ? `[${domain}]` : domain}/.well-known/stellar.toml`);
  let redirects = 0;
  let lastStatus = null;
  try {
    for (;;) {
      if (url.protocol !== "https:") throw new FetchProblem("BLOCKED", "Only https is allowed");
      await assertPublicHost(url.hostname, signal);
      let response;
      try {
        response = await fetch(url, {
          redirect: "manual",
          signal,
          headers: {
            Accept: "text/plain, application/toml, text/*;q=0.9, */*;q=0.1",
            "User-Agent": "kestrel-toml-check/0.1",
          },
        });
      } catch (err) {
        if (signal.aborted || (err && (err.name === "TimeoutError" || err.name === "AbortError"))) {
          throw new FetchProblem("TIMEOUT", "Timed out");
        }
        throw new FetchProblem("FETCH_ERROR", "Network error");
      }
      lastStatus = response.status;
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        try { if (response.body) await response.body.cancel(); } catch {}
        const loc = response.headers.get("location");
        if (!loc) throw new FetchProblem("HTTP_ERROR", "Redirect without Location", { httpStatus: response.status });
        redirects++;
        if (redirects > MAX_REDIRECTS) throw new FetchProblem("BLOCKED", "Too many redirects", { httpStatus: response.status });
        let next;
        try { next = new URL(loc, url); } catch { throw new FetchProblem("HTTP_ERROR", "Bad redirect", { httpStatus: response.status }); }
        if (next.protocol !== "https:") throw new FetchProblem("BLOCKED", "Redirect to non-https URL", { httpStatus: response.status });
        if (next.port && next.port !== "443") throw new FetchProblem("BLOCKED", "Redirect to non-standard port", { httpStatus: response.status });
        if (next.username || next.password) throw new FetchProblem("BLOCKED", "Redirect URL contains credentials", { httpStatus: response.status });
        url = next;
        continue;
      }
      if (response.status === 404 || response.status === 410) {
        try { if (response.body) await response.body.cancel(); } catch {}
        return { ok: false, reason: "NOT_FOUND", httpStatus: response.status, finalUrl: null };
      }
      if (response.status < 200 || response.status >= 300) {
        try { if (response.body) await response.body.cancel(); } catch {}
        return { ok: false, reason: "HTTP_ERROR", httpStatus: response.status, finalUrl: null };
      }
      const declared = Number(response.headers.get("content-length") || 0);
      if (declared > MAX_BODY_BYTES) {
        try { if (response.body) await response.body.cancel(); } catch {}
        return { ok: false, reason: "TOO_LARGE", httpStatus: response.status, finalUrl: null };
      }
      const body = await readBounded(response, signal);
      return { ok: true, body, httpStatus: response.status, finalUrl: url.toString(), contentType: response.headers.get("content-type") || "" };
    }
  } catch (err) {
    if (err instanceof FetchProblem) {
      return { ok: false, reason: err.reason, httpStatus: err.httpStatus ?? lastStatus, finalUrl: null };
    }
    if (signal.aborted) return { ok: false, reason: "TIMEOUT", httpStatus: lastStatus, finalUrl: null };
    return { ok: false, reason: "FETCH_ERROR", httpStatus: lastStatus, finalUrl: null };
  }
}

/** Simple FIFO concurrency limiter with a per-waiter deadline. */
export function createLimiter(max) {
  let active = 0;
  const queue = [];
  const next = () => {
    while (active < max && queue.length) {
      const w = queue.shift();
      if (w.cancelled) continue;
      active++;
      w.resolve(release);
    }
  };
  function release() {
    active--;
    next();
  }
  return {
    /** Resolves to a release function, or null if the deadline passed while queued. */
    acquire(deadlineAt) {
      if (active < max) {
        active++;
        return Promise.resolve(release);
      }
      return new Promise((resolve) => {
        const w = { cancelled: false };
        const timer = setTimeout(() => {
          w.cancelled = true;
          resolve(null);
        }, Math.max(0, deadlineAt - Date.now()));
        w.resolve = (r) => { clearTimeout(timer); resolve(r); };
        queue.push(w);
      });
    },
  };
}
