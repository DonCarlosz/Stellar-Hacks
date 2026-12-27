// URL path <-> active guard synchronization (SPA routing without a router library).

export const GUARD_PATHS = {
  claim: "/claimbait",
  path: "/pathaudit",
  signer: "/signercheck",
};

export const GUARD_TITLES = {
  claim: "Kestrel · 01 ClaimBait",
  path: "Kestrel · 02 PathAudit",
  signer: "Kestrel · 03 SignerCheck",
};

export function guardFromPath(pathname) {
  const clean = String(pathname || "/").trim().toLowerCase().replace(/\/+$/, "") || "/";
  if (clean === "/pathaudit" || clean === "/path") return "path";
  if (clean === "/signercheck" || clean === "/signer") return "signer";
  return "claim";
}

export function pathForGuard(guard) {
  return GUARD_PATHS[guard] || "/";
}

export function titleForGuard(guard) {
  return GUARD_TITLES[guard] || "Kestrel · Pre-sign safety checks for Stellar";
}
