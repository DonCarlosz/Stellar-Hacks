// PathAudit receipts ledger persisted in localStorage, kept per network.
// Only public data is stored: quotes, fills, hashes. Never keys.

const PREFIX = "kestrel.receipts.";
export const MAX_RECEIPTS = 50;

function key(network) {
  return PREFIX + network;
}

function storage() {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadReceipts(network) {
  const s = storage();
  if (!s) return [];
  try {
    const raw = s.getItem(key(network));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function save(network, list) {
  const s = storage();
  if (!s) return;
  try {
    s.setItem(key(network), JSON.stringify(list.slice(0, MAX_RECEIPTS)));
  } catch {
    /* storage full or blocked: keep in-memory only */
  }
}

/** Add a receipt (newest first). Re-reconciling the same hash replaces the old row. */
export function addReceipt(network, receipt) {
  const list = loadReceipts(network).filter((r) => r.hash !== receipt.hash);
  list.unshift({ ...receipt, network, recordedAt: new Date().toISOString() });
  save(network, list);
  return numberedReceipts(list.slice(0, MAX_RECEIPTS));
}

export function clearReceipts(network) {
  const s = storage();
  if (s) {
    try { s.removeItem(key(network)); } catch { /* ignore */ }
  }
  return [];
}

/** Receipts numbered oldest = 1, displayed newest first. */
export function numberedReceipts(list) {
  return list.map((r, i) => ({ ...r, n: list.length - i }));
}
