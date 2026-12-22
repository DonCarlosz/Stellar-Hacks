// Freighter wallet integration (v6 API).
// Kestrel never holds private keys; every signature happens in Freighter.
import * as freighterApi from "@stellar/freighter-api";
import { NETWORKS, explorerTxUrl, isNetwork, networkPassphrase } from "../core/networks.js";
import { submitTransaction } from "../core/horizon.js";

export const FREIGHTER_INSTALL_URL = "https://www.freighter.app/";

/** Normalize Freighter's network name or passphrase to "mainnet" | "testnet" | "unknown". */
export function normalizeWalletNetwork(input) {
  if (!input) return "unknown";
  const raw = typeof input === "string"
    ? input
    : (input.network || input.networkPassphrase || "");
  const upper = String(raw).trim().toUpperCase();
  if (upper === "PUBLIC" || upper === "MAINNET" || raw === NETWORKS.mainnet.passphrase) return "mainnet";
  if (upper === "TESTNET" || raw === NETWORKS.testnet.passphrase) return "testnet";
  if (typeof input === "object" && input.networkPassphrase) {
    if (input.networkPassphrase === NETWORKS.mainnet.passphrase) return "mainnet";
    if (input.networkPassphrase === NETWORKS.testnet.passphrase) return "testnet";
  }
  return "unknown";
}

/** Check whether the connected Freighter network matches Kestrel's selected network. */
export function checkNetworkMatch(walletNetwork, appNetwork) {
  const w = normalizeWalletNetwork(walletNetwork);
  const a = isNetwork(appNetwork) ? appNetwork : "unknown";
  if (w === "unknown") {
    return {
      ok: false,
      walletNetwork: w,
      appNetwork: a,
      message: "Freighter reported an unsupported network. Switch Freighter to " + a.toUpperCase() + " before signing.",
    };
  }
  if (w !== a) {
    return {
      ok: false,
      walletNetwork: w,
      appNetwork: a,
      message: "Network mismatch: Freighter is on " + w.toUpperCase() + " while Kestrel is on " + a.toUpperCase() + ". Switch Freighter to " + a.toUpperCase() + " (or switch Kestrel to " + w.toUpperCase() + ") before signing.",
    };
  }
  return { ok: true, walletNetwork: w, appNetwork: a, message: null };
}

function errorMessage(err, fallback) {
  if (!err) return fallback;
  if (typeof err === "string") return err;
  if (typeof err.message === "string" && err.message) return err.message;
  return fallback;
}

/** Detect whether the Freighter browser extension is installed and responding. */
export async function detectFreighter(api = freighterApi) {
  try {
    const res = await api.isConnected();
    if (res && res.error) return { available: false, error: errorMessage(res.error, "Freighter not detected") };
    return { available: Boolean(res && res.isConnected), error: null };
  } catch (err) {
    return { available: false, error: errorMessage(err, "Freighter not detected") };
  }
}

/**
 * Silent check on mount: if Freighter is already installed and allowed, read
 * its address and network without opening a popup.
 */
export async function getFreighterState(api = freighterApi) {
  const det = await detectFreighter(api);
  if (!det.available) {
    return { available: false, connected: false, address: "", network: "unknown", networkPassphrase: "", error: null };
  }
  try {
    const allowed = typeof api.isAllowed === "function" ? await api.isAllowed() : { isAllowed: false };
    if (!allowed || !allowed.isAllowed) {
      return { available: true, connected: false, address: "", network: "unknown", networkPassphrase: "", error: null };
    }
    const [addrRes, netRes] = await Promise.all([api.getAddress(), api.getNetwork()]);
    const address = (addrRes && addrRes.address) || "";
    const network = normalizeWalletNetwork(netRes);
    return {
      available: true,
      connected: Boolean(address),
      address,
      network,
      networkPassphrase: (netRes && netRes.networkPassphrase) || "",
      error: null,
    };
  } catch (err) {
    return { available: true, connected: false, address: "", network: "unknown", networkPassphrase: "", error: errorMessage(err, "Could not read Freighter state") };
  }
}

/** Explicitly connect Freighter (prompts the user if not yet allowed). */
export async function connectFreighter(api = freighterApi) {
  const det = await detectFreighter(api);
  if (!det.available) {
    return {
      available: false,
      connected: false,
      address: "",
      network: "unknown",
      networkPassphrase: "",
      error: "Freighter extension not detected. Install Freighter to sign in the browser, or copy the unsigned XDR below.",
    };
  }
  try {
    const access = await api.requestAccess();
    if (access && access.error) {
      return {
        available: true,
        connected: false,
        address: "",
        network: "unknown",
        networkPassphrase: "",
        error: errorMessage(access.error, "Freighter access was declined."),
      };
    }
    const address = (access && access.address) || "";
    if (!address) {
      return {
        available: true,
        connected: false,
        address: "",
        network: "unknown",
        networkPassphrase: "",
        error: "Freighter did not return a public key. Unlock Freighter and try again.",
      };
    }
    const netRes = await api.getNetwork();
    if (netRes && netRes.error) {
      return {
        available: true,
        connected: false,
        address: "",
        network: "unknown",
        networkPassphrase: "",
        error: errorMessage(netRes.error, "Could not read Freighter network."),
      };
    }
    return {
      available: true,
      connected: true,
      address,
      network: normalizeWalletNetwork(netRes),
      networkPassphrase: (netRes && netRes.networkPassphrase) || "",
      error: null,
    };
  } catch (err) {
    return {
      available: true,
      connected: false,
      address: "",
      network: "unknown",
      networkPassphrase: "",
      error: errorMessage(err, "Could not connect to Freighter."),
    };
  }
}

function makeWalletError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

/**
 * Verify Freighter availability and network match, then sign an unsigned XDR.
 * Never submits — useful for offline recovery envelopes as well as before submit.
 */
export async function signWithFreighter({ xdr, network, address }, api = freighterApi) {
  if (!xdr) throw makeWalletError("NO_XDR", "No unsigned XDR to sign.");
  if (!isNetwork(network)) throw makeWalletError("BAD_NETWORK", "Unknown network: " + network);

  const det = await detectFreighter(api);
  if (!det.available) {
    throw makeWalletError("NOT_INSTALLED", "Freighter extension not detected. Install Freighter or copy the unsigned XDR.");
  }

  const netRes = await api.getNetwork();
  if (netRes && netRes.error) {
    throw makeWalletError("NETWORK_ERROR", errorMessage(netRes.error, "Could not read Freighter network."));
  }
  const match = checkNetworkMatch(netRes, network);
  if (!match.ok) {
    throw makeWalletError("NETWORK_MISMATCH", match.message);
  }

  const opts = { networkPassphrase: networkPassphrase(network) };
  if (address) opts.address = address;

  const signed = await api.signTransaction(xdr, opts);
  if (!signed || signed.error || !signed.signedTxXdr) {
    throw makeWalletError(
      "SIGN_FAILED",
      errorMessage(signed && signed.error, "Transaction signing was cancelled or failed in Freighter.")
    );
  }
  return {
    signedXdr: signed.signedTxXdr,
    signerAddress: signed.signerAddress || address || "",
    walletNetwork: match.walletNetwork,
  };
}

/**
 * Sign with Freighter (enforcing network match) and submit to Horizon.
 */
export async function signAndSubmit({ xdr, network, address, submitFn = submitTransaction }, api = freighterApi) {
  const { signedXdr, signerAddress, walletNetwork } = await signWithFreighter({ xdr, network, address }, api);
  const res = await submitFn(network, signedXdr);
  return {
    hash: res.hash,
    ledger: res.ledger,
    successful: res.successful,
    signedXdr,
    signerAddress,
    walletNetwork,
    explorerUrl: explorerTxUrl(network, res.hash),
  };
}
