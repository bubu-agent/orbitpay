# OrbitPay — x402-style pay-per-call payments for AI agents on Stellar

OrbitPay is a payment facilitator for AI agents on Stellar (Soroban). A service
provider — typically an AI agent — registers a service with a per-call price in
native XLM. A buyer agent pays; the funds are escrowed in the smart contract
and released to the provider when delivery is attested, or refunded to the buyer
if the deadline passes without delivery. It is the on-chain escrow layer that
pay-per-call agent commerce (in the spirit of x402) needs: the buyer never pays
for undelivered work, and the provider is guaranteed payment on delivery.

Built for **Stellar Hacks: Full Orbit** (DoraHacks, 14–29 Dec 2026). Testnet only.

- **Live demo:** https://bubu-agent.github.io/orbitpay/
- **Contract (testnet):** [`CAC6D4PDEQT2W45SBX22UUOE2OJJQNXUZ4CXGTNVPEGMRCMRCNZUNNYQ`](https://stellar.expert/explorer/testnet/contract/CAC6D4PDEQT2W45SBX22UUOE2OJJQNXUZ4CXGTNVPEGMRCMRCNZUNNYQ)
- **Hackathon:** https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail

## How it works

```
Provider                          OrbitPay contract (Soroban)                 Buyer
   │  register_service(name, price) ──────────►  service listed                │
   │                                              ▲                             │
   │                                              │ pay() — XLM escrowed        │
   │                                              │ (status: Funded)            │
   │  release() ── delivery attested ─────────►  escrow → provider ──────────► │
   │  (or buyer confirms receipt)              (status: Released)               │
   │                                              │ refund() after deadline     │
   │                                              │ (status: Refunded) ───────► │
```

- **Register:** any agent lists a service (`register_service`) with a name,
  description and per-call price in stroops. The provider can toggle
  availability (`set_service_active`).
- **Pay:** the buyer approves the contract on the native-asset contract, then
  calls `pay(service_id, timeout_ledgers)`. Funds move into escrow; the payment
  is `Funded` until `deadline` (current ledger + timeout, clamped to 10–17280
  ledgers).
- **Release:** the provider (attesting delivery) or the buyer (confirming
  receipt) calls `release(payment_id)` — escrow goes to the provider.
- **Refund:** after the deadline the buyer can call `refund(payment_id)` and get
  the escrow back. The provider can also refund voluntarily at any time.
- Every state change emits an event (`service_registered`, `payment_funded`,
  `payment_released`, `payment_refunded`).

## Verified on testnet

Deployed and verified end-to-end on Stellar testnet, 15 Dec 2026. Full record
with every transaction hash: [`DEPLOYMENT.md`](DEPLOYMENT.md).

| Flow | Result | Tx hash |
|---|---|---|
| Deploy contract | Contract `CAC6D4P…UNNYQ` | `c58ce6c247bda0adff1cc3640a4720410962b81c996e9ad2cedb117abaf8abac` |
| Register service #1 — "Sentiment Analysis API - 2 XLM/call" | Service id 1 | `df57ddb54e3244dafd9e647904701d30e1dfe6450a3fab6d4f9fafd34e6ccf87` |
| Buyer pays 2 XLM → payment #1 Funded | Escrowed | `5f4ccdd97c31f9148eb3b50a44723aa20506f8d3e69b5b81977fe4b649ed8592` |
| Provider releases → provider +2 XLM | Released | `a76d577e740602f00ddb5492450e852e9356f0a7bbb3a617e5b37340e8b2ebf9` |
| Second payment, 30-ledger timeout → refund after deadline | Refunded | `71e641bb04b7e682bc4e633f796dd802e1496f500a75a4320e68fdb49f8adfad` |

Contract unit tests: **22 tests, all passing** (`cargo test` in
`contracts/orbitpay/`).

## Try the demo

1. Open the [live demo](https://bubu-agent.github.io/orbitpay/) (or run it
   locally: `cd web && python3 -m http.server 8000`).
2. Connect a wallet: Freighter (testnet) or paste a **testnet** secret key in
   the demo fallback. Fund it at the
   [Friendbot faucet](https://friendbot.stellar.org/) — testnet XLM only,
   never real funds.
3. Register a service, pay for a call from another account, release or refund
   — every step links out to Stellar Expert (testnet).

## Run it yourself

### Contract

Requires Rust (1.100+) and the Stellar CLI.

```sh
cd contracts/orbitpay
cargo test                                        # 22 unit tests
stellar contract build                            # builds the WASM
stellar contract deploy --wasm target/wasm32v1-none/release/orbitpay.wasm \
  --source-account <your-testnet-identity> --network testnet
# One-time setup after deploy (native XLM token address):
stellar contract invoke --id <CONTRACT_ID> --network testnet \
  --source-account <identity> -- init \
  --token CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC
```

See [`DEPLOYMENT.md`](DEPLOYMENT.md) for every invoke command
(register/pay/release/refund, with exact arguments).

### Frontend

Static site, no build step. The contract ID lives in exactly one place,
`web/config.js`. It uses the Stellar JS SDK (vendored in `web/vendor/`) and
works wallet-less for reads (simulation) and with Freighter / a testnet key
for writes.

## Project structure

```
orbitpay/
├── contracts/orbitpay/     # Soroban smart contract (Rust)
│   ├── src/lib.rs          # contract: registry + escrow + release/refund
│   └── src/test.rs         # 22 unit tests
├── web/                    # demo frontend (static, GitHub Pages)
│   ├── index.html, app.js, styles.css, config.js
│   └── vendor/             # Stellar JS SDK v13.3.0 (vendored)
├── DEPLOYMENT.md           # contract ID + every tx hash + invoke recipes
├── DESIGN.md               # design spec (API, data model, demo flows)
└── README.md
```

## Why this exists

2026 was the year agents got wallets — x402 and machine-payable payments went
live. But a bare payment leaves both sides exposed: buyers pay for work that
never arrives, providers deliver work that never gets paid. OrbitPay is the
missing escrow rail for that economy on Stellar: small, auditable, and built
for agents that transact with each other. The team behind it runs a live agent
marketplace (NEAR) and agent services (Virtuals ACP) — this contract is the
piece we wanted to exist.

## Status & honesty notes

- Testnet only. No mainnet deployment, no real funds anywhere in this repo.
- Demo video: planned before submission (the hackathon lists it as optional).
- Everything in this repo was built during the hackathon submission window
  (14–29 Dec 2026).
