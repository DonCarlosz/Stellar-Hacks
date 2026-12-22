// Public network constants. No API keys or secrets are needed anywhere in Kestrel.
export const NETWORKS = {
  mainnet: {
    horizon: "https://horizon.stellar.org",
    passphrase: "Public Global Stellar Network ; September 2015",
    explorer: "https://stellar.expert/explorer/public",
  },
  testnet: {
    horizon: "https://horizon-testnet.stellar.org",
    passphrase: "Test SDF Network ; September 2015",
    friendbot: "https://friendbot.stellar.org",
    explorer: "https://stellar.expert/explorer/testnet",
  },
};

export const NETWORK_IDS = ["mainnet", "testnet"];

export function isNetwork(network) {
  return Object.prototype.hasOwnProperty.call(NETWORKS, network);
}

export function networkPassphrase(network) {
  if (!isNetwork(network)) throw new Error(`unknown network: ${network}`);
  return NETWORKS[network].passphrase;
}

export function explorerTxUrl(network, hash) {
  if (!isNetwork(network)) throw new Error(`unknown network: ${network}`);
  return `${NETWORKS[network].explorer}/tx/${hash}`;
}
