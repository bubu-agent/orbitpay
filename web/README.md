# OrbitPay — Demo Frontend

Static single-page demo for **OrbitPay**, an x402-style pay-per-call payment
facilitator for AI agents on Stellar (Soroban). Built for Stellar Hacks:
Full Orbit. **Testnet only — no real funds.**

## What it does

- **Service marketplace** — lists services from the OrbitPay contract, each
  with a per-call price in XLM and a Pay button (funds go into escrow).
- **Register a service** — publish a service with a name, description and
  per-call price.
- **My escrows** — payments where you are the buyer or the provider, with
  status badges (Funded / Released / Refunded), deadline info, and
  Release / Refund buttons. Refund rules from the contract are enforced in
  the UI: the buyer can refund only after the deadline; the provider can
  refund anytime; release is open to buyer or provider while funded.
- **Activity log** — recent contract events via Soroban RPC (best-effort).
- **Wallet** — Freighter first, with a clearly-labelled testnet-secret-key
  demo fallback (**TESTNET ONLY — never paste a mainnet key**; the key stays
  in page memory only and is never stored).

## Run locally

```bash
cd web
python3 -m http.server 8000
# open http://localhost:8000/
```

Any static file server works (`npx serve`, `python3 -m http.server`, …).
No build step, no install. Open the page, connect Freighter (or paste a
testnet secret key), and use the app. Fund a fresh testnet account via
[Friendbot](https://friendbot.stellar.org).

## Deploy to GitHub Pages

The site is fully static, so any static host works:

1. Create the public repo (coordinator step), e.g. `bubu-agent/orbitpay`.
2. Copy the contents of `web/` to the repo root (or a `docs/` folder).
3. In the repo: **Settings → Pages → Build and deployment → Deploy from a
   branch**, select the branch and folder, save.
4. The site is live at `https://<user>.github.io/<repo>/`.

## Configuration — the contract ID

The contract ID lives in **exactly one place**: `config.js`
(`window.ORBITPAY_CONFIG`). Until the contract is deployed it holds the
placeholder `CAAA…BLOCK`; the app detects this and runs in demo mode — the
UI renders fully, but contract calls are disabled with a clear notice.
Replace that one value with the real testnet contract ID and everything
works; no other file needs to change.

```js
window.ORBITPAY_CONFIG = {
  contractId: "<the real testnet contract ID>",  // <-- paste the deployed ID here
  network: "testnet",
  horizon: "https://horizon-testnet.stellar.org",
  sorobanRpc: "https://soroban-testnet.stellar.org",
  // …
};
```

## Stack

- Plain HTML/CSS/JS, no framework, no build step.
- Stellar JS SDK [`@stellar/stellar-sdk@13.3.0`](https://www.npmjs.com/package/@stellar/stellar-sdk),
  **vendored** in `vendor/stellar-sdk.min.js` (byte-identical to the npm
  package's `dist` bundle) so the demo works even if the CDN is unreachable;
  `app.js` falls back to the jsDelivr CDN if the vendored file fails to load.
- Soroban RPC: `https://soroban-testnet.stellar.org`
- Horizon: `https://horizon-testnet.stellar.org`
- Stellar Expert (testnet): `https://stellar.expert/explorer/testnet`

## Files

| File | Purpose |
|---|---|
| `index.html` | Page structure: header, wallet, marketplace, register form, escrows, activity log, status log |
| `styles.css` | All styling |
| `app.js` | Wallet handling, contract reads/writes, rendering, event log |
| `vendor/stellar-sdk.min.js` | Vendored Stellar JS SDK v13.3.0 (+ license) — the app works without the CDN |
| `config.js` | **The only place the contract ID lives** |
