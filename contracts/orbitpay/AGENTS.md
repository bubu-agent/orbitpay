# Agent instructions

OrbitPay — Soroban smart contract (single crate, no workspace).

## Layout

- `Cargo.toml` — single crate, `soroban-sdk = "29"`
- `src/lib.rs` — contract implementation (`#![no_std]`), `OrbitPay`
- `src/test.rs` — host-side unit tests (`cargo test`, 22 tests)

## Build

From this directory:

```sh
stellar contract build
```

Artifacts land in `target/wasm32v1-none/release/orbitpay.wasm`.
Do not substitute with `cargo build --target wasm32v1-none`.

The `wasm32v1-none` Rust target must be installed
(`rustup target add wasm32v1-none`). Rust 1.84+ required.

## Test

```sh
cargo test
```

## Deploy and invoke (testnet only)

```sh
stellar contract deploy \
  --wasm target/wasm32v1-none/release/orbitpay.wasm \
  --source-account <identity> \
  --network testnet \
  --alias orbitpay

# One-time setup after deploy: native XLM token contract
stellar contract invoke --id orbitpay --network testnet \
  --source-account <identity> -- init \
  --token CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC

stellar contract invoke --id orbitpay --network testnet \
  --source-account <identity> -- list-services
```

Deployed contract ID, all demo-flow tx hashes and the full invoke reference
live in `../../DEPLOYMENT.md`.

## Sandbox note

In this dev VM the Stellar CLI ignores the egress proxy, so direct RPC calls
fail (`client error (Connect)`). Use the local relay
(`/tmp/rpc-relay.py`, forwards to `https://soroban-testnet.stellar.org/`)
with `--rpc-url http://127.0.0.1:8777 --network-passphrase "Test SDF Network ;
September 2015"`. Start the relay fresh in the same shell as the CLI call —
the proxy credential rotates per shell. `cargo` needs
`CARGO_HTTP_MULTIPLEXING=false` for crates.io downloads here.

## Further reading

- https://developers.stellar.org/docs/build/smart-contracts/overview
- https://github.com/stellar/soroban-examples
