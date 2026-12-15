# OrbitPay — Design Spec (shared by contract + frontend builders)

## Concept
OrbitPay is an x402-style pay-per-call payment facilitator for AI agents on Stellar
(Soroban). A service provider (an AI agent) registers a service with a per-call
price in native XLM. A buyer agent pays; funds are escrowed in the contract and
released to the provider when delivery is attested, or refunded to the buyer if
the deadline passes without delivery.

Target: P1, Stellar Hacks: Full Orbit. Deadline submit 29 Dec 2026 20:00 UTC.
All judged artifacts in English. Testnet ONLY — never mainnet / real funds.

## Workdir
`~/workspace/stellar-full-orbit/orbitpay/`
- `contracts/orbitpay/` — Soroban contract (Rust)
- `web/` — static demo frontend (no build step; deploys to GitHub Pages)
- `DEPLOYMENT.md` — contract ID, tx hashes, network (testnet), live URLs
- `README.md` — English, how to run, architecture, contract ID, demo links

## Contract API (Soroban, Rust, stellar-sdk)

Token: **native XLM** via the standard Soroban token interface
(`transfer_from` with buyer auth for escrow, `transfer` out of the contract for
release/refund). Use the current SDK's native-asset client pattern.

### Types
```rust
pub enum PaymentStatus { Funded, Released, Refunded }

pub struct Service {
    pub id: u64,
    pub provider: Address,
    pub name: String,          // max 64 chars
    pub description: String,   // max 280 chars
    pub price: i128,           // stroops (1 XLM = 10_000_000)
    pub active: bool,
}

pub struct Payment {
    pub id: u64,
    pub service_id: u64,
    pub buyer: Address,
    pub provider: Address,
    pub amount: i128,          // stroops, == service price at pay time
    pub status: PaymentStatus,
    pub deadline: u32,         // ledger sequence after which refund is allowed
    pub created_ledger: u32,
}
```

### Functions
| Function | Auth | Behaviour |
|---|---|---|
| `register_service(name, description, price) -> u64` | provider | Validates price > 0, name/desc length. Stores service, returns new id. Emits `service_registered`. |
| `get_service(id) -> Service` | none | Panics if missing. |
| `list_services() -> Vec<u64>` | none | All service ids (ascending). |
| `set_service_active(id, active)` | provider only | Toggles availability. |
| `pay(service_id, timeout_ledgers: u32) -> u64` | buyer | Service must exist + active. `timeout_ledgers` in range 10..=17280 (clamped). Buyer transfers `price` XLM into the contract via `transfer_from`. Creates Payment status=Funded, deadline = current ledger + timeout. Emits `payment_funded`. Returns payment id. |
| `release(payment_id)` | provider OR buyer | Payment must be Funded. Transfers escrow to provider. Status=Released. Emits `payment_released`. |
| `refund(payment_id)` | buyer after deadline, OR provider anytime | Payment must be Funded. Transfers escrow back to buyer. Status=Refunded. Emits `payment_refunded`. |
| `get_payment(id) -> Payment` | none | Panics if missing. |
| `list_payments_by_buyer(buyer) -> Vec<u64>` | none | Payment ids for that buyer. |
| `list_payments_by_provider(provider) -> Vec<u64>` | none | Payment ids for that provider. |

### Rules / edge cases
- `pay` on inactive/missing service fails. `release`/`refund` on non-Funded payment fail.
- `refund` by buyer before deadline fails; by provider anytime succeeds (voluntary refund).
- Amounts are stroops (i128). Zero/negative prices rejected.
- Counters for service ids / payment ids start at 1 and increment.
- All state changes emit events (topics: `service_registered`, `payment_funded`,
  `payment_released`, `payment_refunded`).
- Unit tests must cover: register + get, pay escrows funds, release pays provider,
  refund after deadline returns buyer funds, refund before deadline fails for buyer,
  release/refund on settled payment fails, inactive service cannot be paid.

## Frontend (web/, static site, English UI)
- Single-page app, plain HTML/CSS/JS, Stellar JS SDK (`@stellar/stellar-sdk`, CDN or
  vendored). No build step.
- Config: contract ID lives in ONE place — `web/config.js` (`window.ORBITPAY_CONFIG = { contractId, network: "testnet", horizon: "https://horizon-testnet.stellar.org" }`). If the contract is not deployed yet, use placeholder `"CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABLOCK"` and build against it; the coordinator wires the real ID later.
- Wallet: Freighter first (`window.freighterApi`), with a clearly-labelled demo fallback:
  paste a testnet secret key (testnet only). Never ask for mainnet keys.
- Sections: (1) header with contract ID + Stellar Expert testnet link; (2) service
  marketplace — list services from contract, each with price + Pay button;
  (3) register-service form; (4) my escrows — buyer/provider payment lists with
  Release / Refund buttons + status badges; (5) activity log (recent contract
  events via Horizon, best-effort).
- Must work from a static host (GitHub Pages). All text English.

## Demo flows (must all work on testnet, recorded in DEPLOYMENT.md with tx hashes)
1. Register service "Sentiment Analysis API — 2 XLM/call" → service id.
2. Buyer pays → payment FUNDED (tx hash).
3. Provider releases → provider receives 2 XLM (tx hash).
4. Second payment with short timeout (e.g. 30 ledgers) → wait past deadline →
   buyer refunds → buyer gets XLM back (tx hash).
5. Registry listing shows the service.

## Shared facts
- Network: Stellar **testnet**. Horizon: https://horizon-testnet.stellar.org.
  Friendbot faucet: https://friendbot.stellar.org.
- Stellar Expert testnet: https://stellar.expert/explorer/testnet.
- Repo (to be created by coordinator at assembly): `bubu-agent/orbitpay`, public.
- gh CLI is logged in as `bubu-agent` (token has `repo` scope). Git user:
  bubu-agent / raditmaju29@gmail.com.
- Rust 1.100.1 at `~/.cargo/bin` (add to PATH). Stellar CLI NOT installed yet —
  install the prebuilt binary (fast) or `cargo install stellar-cli`.
