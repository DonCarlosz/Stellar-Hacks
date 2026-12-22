// SignerCheck engine (pure). Day 1: readSignerState implemented; simulation is
// completed on Day 4.

/** Horizon account -> SignerState */
export function readSignerState(account) {
  if (!account) throw new Error("account is required");
  const signers = Array.isArray(account.signers) ? account.signers : [];
  const master = signers.find((s) => s.key === account.account_id || s.key === account.id);
  return {
    accountId: account.account_id || account.id,
    sequence: String(account.sequence ?? "0"),
    masterWeight: master ? Number(master.weight) : 1,
    signers: signers
      .filter((s) => s !== master)
      .map((s) => ({ key: s.key, weight: Number(s.weight), type: s.type })),
    thresholds: {
      low: Number(account.thresholds?.low_threshold ?? 0),
      med: Number(account.thresholds?.med_threshold ?? 0),
      high: Number(account.thresholds?.high_threshold ?? 0),
    },
    flags: { auth_immutable: Boolean(account.flags?.auth_immutable) },
  };
}

/** Implemented on Day 4. */
export function applyChanges(state, changes) {
  void state; void changes;
  throw new Error("not implemented: applyChanges (Day 4)");
}

/** Implemented on Day 4. */
export function permissionMatrix(state) {
  void state;
  throw new Error("not implemented: permissionMatrix (Day 4)");
}

/** Implemented on Day 4. */
export function simulateSignerChange(input) {
  void input;
  throw new Error("not implemented: simulateSignerChange (Day 4)");
}

/** Implemented on Day 5. */
export function parseSetOptionsXdr(xdr, network, currentState) {
  void xdr; void network; void currentState;
  throw new Error("not implemented: parseSetOptionsXdr (Day 5)");
}
