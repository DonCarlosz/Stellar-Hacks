import test from "node:test";
import assert from "node:assert/strict";
import { guardFromPath, pathForGuard, titleForGuard } from "../src/lib/routing.js";
import { describeSubmissionError } from "../src/core/horizon.js";
import { validateAmount, validateTolerancePct } from "../src/lib/pathauditScan.js";

test("routing: guardFromPath resolves deep links and trailing slashes", () => {
  assert.equal(guardFromPath("/"), "claim");
  assert.equal(guardFromPath("/claimbait"), "claim");
  assert.equal(guardFromPath("/claimbait/"), "claim");
  assert.equal(guardFromPath("/pathaudit"), "path");
  assert.equal(guardFromPath("/PATHAUDIT/"), "path");
  assert.equal(guardFromPath("/signercheck"), "signer");
  assert.equal(guardFromPath("/signercheck/"), "signer");
  assert.equal(guardFromPath("/unknown-route"), "claim");
});

test("routing: pathForGuard and titleForGuard return canonical values", () => {
  assert.equal(pathForGuard("claim"), "/claimbait");
  assert.equal(pathForGuard("path"), "/pathaudit");
  assert.equal(pathForGuard("signer"), "/signercheck");
  assert.match(titleForGuard("path"), /PathAudit/);
  assert.match(titleForGuard("signer"), /SignerCheck/);
});

test("describeSubmissionError decodes Horizon tx and op result codes", () => {
  const errWith = (resultCodes) => Object.assign(new Error("failed"), { status: 400, resultCodes });
  assert.match(describeSubmissionError(errWith({ transaction: "tx_bad_seq" }), "testnet"), /sequence number/i);
  assert.match(describeSubmissionError(errWith({ transaction: "tx_bad_auth" }), "testnet"), /threshold/i);
  assert.match(describeSubmissionError(errWith({ transaction: "tx_too_late" }), "testnet"), /expired/i);
  assert.match(describeSubmissionError(errWith({ transaction: "tx_failed", operations: ["op_success", "op_under_dest_min"] }), "testnet"), /destMin/i);
  assert.match(describeSubmissionError(errWith({ transaction: "tx_failed", operations: ["op_over_source_max"] }), "testnet"), /sendMax/i);
  assert.match(describeSubmissionError(errWith({ transaction: "tx_failed", operations: ["op_low_reserve"] }), "testnet"), /0.5 XLM/i);
  assert.match(describeSubmissionError(errWith({ transaction: "tx_failed", operations: ["op_does_not_exist"] }), "testnet"), /no longer exists/i);
});

test("describeSubmissionError preserves Freighter wallet messages and handles timeouts", () => {
  const walletErr = Object.assign(new Error("Freighter is on mainnet while Kestrel is on testnet."), { code: "NETWORK_MISMATCH" });
  assert.equal(describeSubmissionError(walletErr, "testnet"), "Freighter is on mainnet while Kestrel is on testnet.");
  const timeoutErr = Object.assign(new Error("timed out"), { status: 0, kind: "timeout" });
  assert.match(describeSubmissionError(timeoutErr, "testnet"), /did not answer in time/i);
});

test("validateAmount enforces Stellar int64 stroop max and rejects invalid formats", () => {
  assert.equal(validateAmount("100"), null);
  assert.equal(validateAmount("922337203685.4775807"), null);
  assert.match(validateAmount("922337203685.4775808"), /maximum/i);
  assert.match(validateAmount("99999999999999999"), /maximum/i);
  assert.match(validateAmount("1e5"), /positive number/i);
  assert.match(validateAmount("-10"), /positive number/i);
  assert.match(validateAmount("0.00000001"), /7 decimals/i);
  assert.match(validateAmount("0"), /greater than zero/i);
  assert.match(validateAmount(""), /Enter an amount/i);
});

test("validateTolerancePct validates 0 to 50% with up to 2 decimals", () => {
  assert.equal(validateTolerancePct("0"), null);
  assert.equal(validateTolerancePct("1"), null);
  assert.equal(validateTolerancePct("0.25"), null);
  assert.equal(validateTolerancePct("50"), null);
  assert.ok(validateTolerancePct(""));
  assert.ok(validateTolerancePct("-1"));
  assert.ok(validateTolerancePct("50.01"));
  assert.ok(validateTolerancePct("1.234"));
  assert.ok(validateTolerancePct("abc"));
});
