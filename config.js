// OrbitPay demo frontend — configuration.
//
// THE contract ID lives in exactly ONE place: this file.
// When the Soroban contract is deployed, replace the placeholder below with
// the real testnet contract ID. Nothing else in the app needs to change.
//
// Testnet only. Never put a mainnet contract ID or a mainnet key here.
window.ORBITPAY_CONFIG = {
  // Testnet contract ID (deployed + verified 15 Dec 2026).
  // https://stellar.expert/explorer/testnet/contract/CAC6D4PDEQT2W45SBX22UUOE2OJJQNXUZ4CXGTNVPEGMRCMRCNZUNNYQ
  contractId: "CAC6D4PDEQT2W45SBX22UUOE2OJJQNXUZ4CXGTNVPEGMRCMRCNZUNNYQ",
  network: "testnet",
  networkPassphrase: "Test SDF Network ; September 2015",
  horizon: "https://horizon-testnet.stellar.org",
  sorobanRpc: "https://soroban-testnet.stellar.org",
  friendbot: "https://friendbot.stellar.org",
  stellarExpert: "https://stellar.expert/explorer/testnet",
  // Native XLM Stellar Asset Contract (testnet) — the payment token.
  // Used for the approve step before pay (standard transfer_from flow).
  nativeToken: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
};
