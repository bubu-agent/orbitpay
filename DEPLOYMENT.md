# OrbitPay — Deployment (Stellar Testnet)

> Deployed and verified end-to-end on **Stellar testnet** on 15 Dec 2026.
> All demo flows from `DESIGN.md` executed on-chain with tx hashes below.
> Testnet only — no mainnet, no real funds.

## Contract

| Item | Value |
|---|---|
| Contract ID | `CAC6D4PDEQT2W45SBX22UUOE2OJJQNXUZ4CXGTNVPEGMRCMRCNZUNNYQ` |
| Network | Stellar **testnet** (`Test SDF Network ; September 2015`) |
| Horizon | https://horizon-testnet.stellar.org |
| Stellar Expert | https://stellar.expert/explorer/testnet/contract/CAC6D4PDEQT2W45SBX22UUOE2OJJQNXUZ4CXGTNVPEGMRCMRCNZUNNYQ |
| Source | `contracts/orbitpay/` (Rust, soroban-sdk 29.0.1, Rust 1.100.1, Stellar CLI 30.0.1) |
| WASM | `contracts/orbitpay/target/wasm32v1-none/release/orbitpay.wasm` (8,581 bytes) |
| Payment token | Native XLM via the Stellar Asset Contract `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |

## Testnet identities (public addresses only — no secret keys here)

The identities live in the Stellar CLI config (`~/.config/stellar/identity/`).
Secret keys are stored only there, never in this repo.

| Role | Identity name | Public address |
|---|---|---|
| Provider | `orbitpay-provider` | `GCLBNNZLBKVBXZMAVNCJ7TCPQR3JES4T7OVW27VQPY6K5RGQFHOCAMIY` |
| Buyer | `orbitpay-buyer` | `GDF6F6SW436HI4EMS2AL2SVUYCPQJY3LHNHGTYXOANWRJ3NKIJKIHQI6` |

Both were funded with 10,000 testnet XLM each via Friendbot:
- Provider funding tx: `f8c21788fbb4c12c7f6bb499e2e0284ed07d4063ea4ef60c04f100ea0f504f81`
- Buyer funding tx: `c29f340d86822c2468dfe6a510de70d130bc6a754b3627be80f9598d441b89de`

## Deploy

| Step | Tx hash |
|---|---|
| Deploy contract | `c58ce6c247bda0adff1cc3640a4720410962b81c996e9ad2cedb117abaf8abac` |
| `init` (set native XLM token address) | `8a6e2c136efa1bbe838fa48971f9c4a88b2fe14e1cef05cbe49b0d91c8a007b8` |

## Demo flows (all verified on-chain)

### Flow 1 — Register service
Service **"Sentiment Analysis API - 2 XLM/call"**, price 2 XLM (20,000,000 stroops)
→ service id **1**. Event `service_registered` emitted.

| Tx hash |
|---|
| `df57ddb54e3244dafd9e647904701d30e1dfe6450a3fab6d4f9fafd34e6ccf87` |

### Flow 2 — Buyer pays → payment FUNDED
Buyer first approves the contract as spender on the native-asset contract
(standard `transfer_from` flow), then `pay` escrows 2 XLM in the contract.
Payment id **1**, created ledger 6259094, deadline 6259194. Events `transfer`
(buyer → contract, 20,000,000 stroops) and `payment_funded` emitted.

| Step | Tx hash |
|---|---|
| `approve` (buyer → contract, 20,000,000, live until ledger 6279088) | `7deff24f7ff5f5ea98707ec420c9e0529aede00f49d761638678b91a06ca3954` |
| `pay` (service 1, timeout 100 ledgers) | `5f4ccdd97c31f9148eb3b50a44723aa20506f8d3e69b5b81977fe4b649ed8592` |

### Flow 3 — Provider releases → provider receives 2 XLM
`release` by the provider. Events `transfer` (contract → provider,
20,000,000 stroops) and `payment_released` emitted. Payment 1 status is now
`Released`; provider balance after release: 9999.7258642 XLM (10,000 funded
+ 2.00 received − tx fees for deploy/init/register/release).

| Tx hash |
|---|
| `a76d577e740602f00ddb5492450e852e9356f0a7bbb3a617e5b37340e8b2ebf9` |

### Flow 4 — Second payment, short timeout → refund after deadline
Payment id **2**, created ledger 6259104, deadline **6259134** (timeout 30
ledgers). After the ledger passed 6259134, the buyer called `refund` and got
the 2 XLM back. Events `transfer` (contract → buyer, 20,000,000 stroops) and
`payment_refunded` emitted. Payment 2 status is now `Refunded`; buyer balance
after refund: 9997.9196183 XLM.

| Step | Tx hash |
|---|---|
| `approve` (buyer → contract, 20,000,000, live until ledger 6279099) | `d266d31b38c3c7c033abe95e16ca7e35539f5d43b5937ee80da58f2152aaf031` |
| `pay` (service 1, timeout 30 ledgers) | `a3b8f9a8f016c9bb80fc85040ab184820c82b16710df86f20e6d051a8f687b04` |
| `refund` by buyer (ledger 6259137, past deadline 6259134) | `71e641bb04b7e682bc4e633f796dd802e1496f500a75a4320e68fdb49f8adfad` |

### Flow 5 — Registry listing shows the service

```
$ stellar contract invoke --id CAC6D4PDEQT2W45SBX22UUOE2OJJQNXUZ4CXGTNVPEGMRCMRCNZUNNYQ \
    --network testnet --source-account orbitpay-provider -- list-services
[1]

$ ... -- get-service --id 1
{"active":true,"description":"Per-call sentiment scoring for agent text, delivered off-chain with on-chain escrow.","id":1,"name":"Sentiment Analysis API - 2 XLM/call","price":"20000000","provider":"GCLBNNZLBKVBXZMAVNCJ7TCPQR3JES4T7OVW27VQPY6K5RGQFHOCAMIY"}

$ ... -- list-payments-by-buyer --buyer GDF6F6SW436HI4EMS2AL2SVUYCPQJY3LHNHGTYXOANWRJ3NKIJKIHQI6
[1,2]
$ ... -- list-payments-by-provider --provider GCLBNNZLBKVBXZMAVNCJ7TCPQR3JES4T7OVW27VQPY6K5RGQFHOCAMIY
[1,2]
```

## How to invoke each function

`CONTRACT=CAC6D4PDEQT2W45SBX22UUOE2OJJQNXUZ4CXGTNVPEGMRCMRCNZUNNYQ`
(also saved as the `orbitpay` alias in the CLI config). All amounts are
stroops (1 XLM = 10,000,000). `--source-account` must be a funded testnet
identity; the address arguments accept identity names too.

```sh
# One-time setup (already done on this deployment; fails if called twice)
stellar contract invoke --id $CONTRACT --network testnet --source-account orbitpay-provider \
  -- init --token CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC

# Register a service (provider signs; returns service id)
stellar contract invoke --id $CONTRACT --network testnet --source-account orbitpay-provider \
  -- register-service --provider GCLBNNZLBKVBXZMAVNCJ7TCPQR3JES4T7OVW27VQPY6K5RGQFHOCAMIY \
  --name "Sentiment Analysis API - 2 XLM/call" \
  --description "Per-call sentiment scoring for agent text." --price 20000000

# Read a service / list all services
stellar contract invoke --id $CONTRACT --network testnet --source-account orbitpay-provider \
  -- get-service --id 1
stellar contract invoke --id $CONTRACT --network testnet --source-account orbitpay-provider \
  -- list-services

# Toggle availability (only the service provider)
stellar contract invoke --id $CONTRACT --network testnet --source-account orbitpay-provider \
  -- set-service-active --provider GCLBNNZLBKVBXZMAVNCJ7TCPQR3JES4T7OVW27VQPY6K5RGQFHOCAMIY \
  --id 1 --active false

# Pay (buyer signs). FIRST approve the contract on the native-asset contract:
stellar contract invoke --id CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC \
  --network testnet --source-account orbitpay-buyer \
  -- approve --from GDF6F6SW436HI4EMS2AL2SVUYCPQJY3LHNHGTYXOANWRJ3NKIJKIHQI6 \
  --spender $CONTRACT --amount 20000000 --live-until-ledger 6279088
# ...then pay (timeout_ledgers is clamped to 10..=17280; returns payment id)
stellar contract invoke --id $CONTRACT --network testnet --source-account orbitpay-buyer \
  -- pay --buyer GDF6F6SW436HI4EMS2AL2SVUYCPQJY3LHNHGTYXOANWRJ3NKIJKIHQI6 \
  --service-id 1 --timeout-ledgers 100

# Release escrow to the provider (provider OR buyer signs)
stellar contract invoke --id $CONTRACT --network testnet --source-account orbitpay-provider \
  -- release --caller GCLBNNZLBKVBXZMAVNCJ7TCPQR3JES4T7OVW27VQPY6K5RGQFHOCAMIY --payment-id 1

# Refund escrow to the buyer (buyer only after the deadline; provider anytime)
stellar contract invoke --id $CONTRACT --network testnet --source-account orbitpay-buyer \
  -- refund --caller GDF6F6SW436HI4EMS2AL2SVUYCPQJY3LHNHGTYXOANWRJ3NKIJKIHQI6 --payment-id 2

# Read a payment / list payments
stellar contract invoke --id $CONTRACT --network testnet --source-account orbitpay-provider \
  -- get-payment --id 1
stellar contract invoke --id $CONTRACT --network testnet --source-account orbitpay-provider \
  -- list-payments-by-buyer --buyer GDF6F6SW436HI4EMS2AL2SVUYCPQJY3LHNHGTYXOANWRJ3NKIJKIHQI6
stellar contract invoke --id $CONTRACT --network testnet --source-account orbitpay-provider \
  -- list-payments-by-provider --provider GCLBNNZLBKVBXZMAVNCJ7TCPQR3JES4T7OVW27VQPY6K5RGQFHOCAMIY
```

> Sandbox note: in this dev VM the Stellar CLI cannot reach Soroban RPC
> directly (it ignores the egress proxy). All commands above were run via a
> local relay (`/tmp/rpc-relay.py`, forwards JSON-RPC to
> `https://soroban-testnet.stellar.org/` with `--rpc-url http://127.0.0.1:8777
> --network-passphrase "Test SDF Network ; September 2015"`). On a normal
> machine the commands work as written, without the relay.

## `stellar contract inspect` output (WASM metadata + interface)

```
Env Meta: AAAAAAAAAB0AAAAA
 • Protocol Version: 29
Contract Meta:
 • rsver: 1.100.1
 • rssdkver: 29.0.1#e1671a0cb58d4b8c0bb8de115caf080ca01676e8
 • rssdk_spec_shaking: 2
 • cliver: 30.0.1#f2a7b74175c34585f3b30a1abf42a2d41cbcc390
Contract Spec:
 • Struct: Payment
     Fields: amount: I128, buyer: Address, created_ledger: U32, deadline: U32,
             id: U64, provider: Address, service_id: U64, status: PaymentStatus
 • Struct: Service
     Fields: active: Bool, description: String, id: U64, name: String,
             price: I128, provider: Address
 • Union: PaymentStatus — cases: Funded, Released, Refunded
 • Function: init
 • Function: register_service
 • Function: get_service
 • Function: list_services
 • Function: set_service_active
 • Function: pay
 • Function: release
 • Function: refund
 • Function: get_payment
 • Function: list_payments_by_buyer
 • Function: list_payments_by_provider
```

## Design note: the extra `init` function

`DESIGN.md` lists no `init`, but the contract needs to know the payment-token
address, and that address must be settable both on-chain (native XLM SAC) and
in unit tests (mock token contract). `init(token)` is a one-time setup called
right after deploy; it adds no behaviour to the listed API and the frontend
never needs to call it. All 11 functions from `DESIGN.md` are implemented
exactly as specified.

## Frontend fix — "My Escrows" panel (15 Dec 2026, after submission)

**Bug:** `list_payments_by_buyer` / `list_payments_by_provider` called from
`web/app.js` failed simulation with `HostError: Error(WasmVm, InvalidAction)`,
so the "My Escrows" panel never rendered — while the same functions worked
via the Stellar CLI.

**Root cause (frontend-only, contract untouched):** `@stellar/stellar-sdk`
13.3.0 `nativeToScVal(value, type)` infers the ScVal type from the JS value
and ignores the `type` argument for scalars — `"address"` encodes as a
`String`, `"i128"` as a `String` (string input) or `u64` (number/BigInt
input), `"u32"` as `u64`. The contract then rejects the mistyped argument.
Verified live: `nativeToScVal(G..., "address")` → `scvString`;
`new S.Address(G...).toScVal()` → `scvAddress`. Same class of bug also broke
`register_service` (missing `provider` arg + `i128` price), `pay` (missing
`buyer` arg + `u32` timeout), `release`/`refund` (missing `caller` arg), and
`assembleTransaction` returns a `TransactionBuilder` in SDK 13 (the old code
called `.sign()`/`.toXDR()` on it — must `.build()` first). `pay` additionally
never did the required SAC `approve` step, so it would fail on-chain with
insufficient allowance. `getTransaction` also throws `Bad union switch: 4`
when decoding current testnet tx meta — confirmation now falls back to Horizon.

**Fix (`web/app.js`, `web/config.js` only):** XDR-constructor helpers
`toScValAddress` / `toScValI128` / `toScValU32`; all call sites corrected;
`callWrite` takes an optional contract id; `payForService` approves the SAC
first; `pollTransaction` falls back to Horizon on meta-decode errors.

**Live end-to-end verification (15 Dec 2026, exact frontend sequences):**
approve tx `6576fcd2455a1546d8717461a66a6aed094bf75548856faf0b36e1cc3fdf6f39`
(SUCCESS) → pay tx `a04ab41264515bf8da1b9fd7d9cc884bf8d1a4c6db4dbd9f6bc03a11eacd7a36`
(SUCCESS) → **payment 3 created, status Funded, 2 XLM**. Panel now returns
`list_payments_by_buyer` → `[1, 2, 3]`, `list_payments_by_provider` →
`[1, 2, 3]`; payment 1 `Released`, payment 2 `Refunded`, payment 3 `Funded`.
Release simulation on payment 3 (provider caller) succeeds with 1 auth.
Payment 3 is intentionally left Funded so judges can settle it from the demo.

## Tests

`cargo test` in `contracts/orbitpay/`: **22 tests, all passing**, covering
register/get, validation (price ≤ 0, name > 64, description > 280), pay
escrows funds, timeout clamping (5 → 10, 99999 → 17280), release pays the
provider (by provider and by buyer), refund after deadline returns buyer
funds, refund before deadline fails for buyer, provider voluntary refund
anytime, release/refund on settled payments fail, release/refund by a
stranger fail, inactive service cannot be paid, `set_service_active` by a
non-provider fails, `init` twice fails, and all four events emitted
(`service_registered`, `payment_funded`, `payment_released`,
`payment_refunded`).
