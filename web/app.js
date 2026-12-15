/* OrbitPay demo frontend.
 *
 * Static single-page app, no build step. Talks to the OrbitPay Soroban
 * contract on Stellar testnet via @stellar/stellar-sdk v13 (CDN) and the
 * Soroban RPC. Wallet: Freighter first, with a clearly-labelled
 * testnet-secret-key demo fallback. Testnet only — never mainnet.
 *
 * The contract ID lives in exactly ONE place: config.js
 * (window.ORBITPAY_CONFIG.contractId). Until the contract is deployed the
 * placeholder there is detected and the app runs in demo mode: the UI
 * renders, but contract calls are disabled with a clear notice.
 */
(function () {
  "use strict";

  var S = window.StellarSdk;
  var CFG = window.ORBITPAY_CONFIG || {};
  var STROOPS_PER_XLM = 10000000n;

  /* ------------------------------------------------------------------ */
  /* Config / state                                                      */
  /* ------------------------------------------------------------------ */

  var rpcServer = null;
  var horizonServer = null;
  var wallet = null; // { type: 'freighter' | 'secret', publicKey, keypair? }
  var escrowRole = "buyer";
  var latestLedger = null;

  function sdkReady() {
    return !!S && !!S.rpc && !!S.rpc.Server;
  }

  /** If the vendored SDK did not load, try the CDN once before giving up. */
  function loadSdkFromCdn() {
    return new Promise(function (resolve) {
      if (sdkReady()) { resolve(true); return; }
      var script = document.createElement("script");
      script.src = "https://cdn.jsdelivr.net/npm/@stellar/stellar-sdk@13.3.0/dist/stellar-sdk.min.js";
      script.onload = function () { S = window.StellarSdk; resolve(sdkReady()); };
      script.onerror = function () { resolve(false); };
      document.head.appendChild(script);
    });
  }

  function contractDeployed() {
    return sdkReady() && S.StrKey.isValidContract(CFG.contractId || "");
  }

  function getRpc() {
    if (!rpcServer) rpcServer = new S.rpc.Server(CFG.sorobanRpc);
    return rpcServer;
  }

  function getHorizon() {
    if (!horizonServer) horizonServer = new S.Horizon.Server(CFG.horizon);
    return horizonServer;
  }

  /* ------------------------------------------------------------------ */
  /* Small helpers                                                       */
  /* ------------------------------------------------------------------ */

  function $(id) { return document.getElementById(id); }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function shortAddr(addr) {
    if (!addr || addr.length < 12) return addr || "";
    return addr.slice(0, 6) + "…" + addr.slice(-4);
  }

  function expertTxUrl(hash) {
    return CFG.stellarExpert + "/tx/" + hash;
  }

  function expertAccountUrl(addr) {
    return CFG.stellarExpert + "/account/" + addr;
  }

  /** Stroops (BigInt) -> "2" / "0.5" XLM string. */
  function stroopsToXlm(stroops) {
    var v = typeof stroops === "bigint" ? stroops : BigInt(stroops);
    var whole = v / STROOPS_PER_XLM;
    var frac = v % STROOPS_PER_XLM;
    if (frac === 0n) return whole.toString();
    return whole.toString() + "." + frac.toString().padStart(7, "0").replace(/0+$/, "");
  }

  /** "2.5" XLM -> stroops BigInt. Parses the decimal string exactly (no floats). */
  function xlmToStroops(xlmStr) {
    var parts = String(xlmStr).trim().split(".");
    var whole = BigInt(parts[0] === "" ? "0" : parts[0]);
    var frac = (parts[1] || "").padEnd(7, "0").slice(0, 7);
    return whole * STROOPS_PER_XLM + BigInt(frac === "" ? "0" : frac);
  }

  /* ------------------------------------------------------------------ */
  /* ScVal encoding — do NOT use S.nativeToScVal for address/i128/u32.  */
  /* In @stellar/stellar-sdk 13.3.0 it infers the type from the JS      */
  /* value and ignores the type name: "address" becomes a String,       */
  /* "i128" becomes a String (string input) or u64 (number/BigInt      */
  /* input), and "u32" becomes u64. The contract then rejects the call  */
  /* with HostError InvalidAction. Build those ScVals with the XDR      */
  /* constructors below instead. ("string", "bool" and "u64" via        */
  /* nativeToScVal are fine — verified against live testnet.)           */
  /* ------------------------------------------------------------------ */

  function toScValAddress(addr) {
    return new S.Address(addr).toScVal();
  }

  function toScValI128(big) {
    var v = typeof big === "bigint" ? big : BigInt(big);
    if (v < 0n) throw new Error("i128 amount must not be negative here.");
    return S.xdr.ScVal.scvI128(new S.xdr.Int128Parts({
      hi: S.xdr.Int64.fromString((v >> 64n).toString()),
      lo: S.xdr.Uint64.fromString((v & 0xFFFFFFFFFFFFFFFFn).toString()),
    }));
  }

  function toScValU32(n) {
    return S.xdr.ScVal.scvU32(n);
  }

  /** Recursively convert scValToNative output into plain JSON-safe values. */
  function normalize(value) {
    if (typeof value === "bigint") {
      return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value.toString();
    }
    if (value && typeof value === "object") {
      if (typeof value.tag === "string" && Array.isArray(value.values)) {
        // Soroban enum, e.g. PaymentStatus -> { tag: "Funded", values: [] }
        return value.values.length ? { status: value.tag, values: value.values.map(normalize) } : value.tag;
      }
      if (Array.isArray(value)) return value.map(normalize);
      var out = {};
      Object.keys(value).forEach(function (k) { out[k] = normalize(value[k]); });
      return out;
    }
    return value;
  }

  function statusText(status) {
    if (typeof status === "string") return status;
    if (status && typeof status === "object" && status.status) return status.status;
    return String(status);
  }

  /* ------------------------------------------------------------------ */
  /* Status log                                                          */
  /* ------------------------------------------------------------------ */

  function logStatus(kind, html) {
    var log = $("status-log");
    var first = log.querySelector("p.muted");
    if (first) first.remove();
    var p = document.createElement("p");
    p.className = kind; // ok | err | info
    p.innerHTML = html;
    log.prepend(p);
  }

  function logInfo(html) { logStatus("info", html); }
  function logOk(html) { logStatus("ok", html); }
  function logErr(html) { logStatus("err", html); }

  /* ------------------------------------------------------------------ */
  /* Contract calls                                                      */
  /* ------------------------------------------------------------------ */

  function requireDeployed() {
    if (!sdkReady()) throw new Error("Stellar SDK is not loaded.");
    if (!contractDeployed()) {
      throw new Error("Contract not deployed yet — the placeholder contract ID in config.js has not been replaced with the real testnet contract ID.");
    }
    return new S.Contract(CFG.contractId);
  }

  function buildTx(sourceAccount, contract, fnName, args) {
    var builder = new S.TransactionBuilder(sourceAccount, {
      fee: S.BASE_FEE,
      networkPassphrase: S.Networks.TESTNET,
    });
    builder.addOperation(contract.call.apply(contract, [fnName].concat(args)));
    return builder.setTimeout(30).build();
  }

  /** Read-only contract call via simulateTransaction. Works without a wallet. */
  async function callRead(fnName, args) {
    var contract = requireDeployed();
    // Throwaway source account: read-only simulation does not need a funded account.
    var source = wallet
      ? new S.Account(wallet.publicKey, "0")
      : new S.Account(S.Keypair.random().publicKey(), "0");
    var tx = buildTx(source, contract, fnName, args || []);
    var sim = await getRpc().simulateTransaction(tx);
    if (sim.error) throw new Error("Simulation failed: " + sim.error);
    if (!sim.result || !sim.result.retval) throw new Error("Simulation returned no result.");
    return normalize(S.scValToNative(sim.result.retval));
  }

  /** State-changing contract call: simulate, assemble, sign, send, confirm.
   * contractId defaults to the OrbitPay contract; pass CFG.nativeToken for
   * the SAC approve step before pay. */
  async function callWrite(fnName, args, contractId) {
    if (!wallet) throw new Error("Connect a wallet first.");
    var contract = new S.Contract(contractId || CFG.contractId);
    var account = await getRpc().getAccount(wallet.publicKey);
    var tx = buildTx(account, contract, fnName, args || []);
    var sim = await getRpc().simulateTransaction(tx);
    if (sim.error) throw new Error("Simulation failed: " + sim.error);
    // In stellar-sdk 13, assembleTransaction returns a TransactionBuilder —
    // build() it first; the Transaction it returns has sign()/toXDR().
    var assembled = S.rpc.assembleTransaction(tx, sim).build();

    var signedXdr;
    if (wallet.type === "freighter") {
      var signed = await window.freighterApi.signTransaction(assembled.toXDR(), {
        networkPassphrase: S.Networks.TESTNET,
        address: wallet.publicKey,
      });
      signedXdr = typeof signed === "string" ? signed : signed.signedTxXdr;
      if (!signedXdr) throw new Error("Freighter did not return a signed transaction.");
    } else {
      assembled.sign(wallet.keypair);
      signedXdr = assembled.toXDR();
    }

    var sendRes = await getRpc().sendTransaction(S.TransactionBuilder.fromXDR(signedXdr, S.Networks.TESTNET));
    if (sendRes.errorResult) {
      throw new Error("Transaction rejected: " + JSON.stringify(sendRes.errorResult).slice(0, 300));
    }
    var hash = sendRes.hash;
    logInfo("Transaction submitted: <a href=\"" + expertTxUrl(hash) + "\" target=\"_blank\" rel=\"noopener\">" + escapeHtml(hash) + "</a> — waiting for confirmation…");
    var receipt = await pollTransaction(hash);
    if (receipt.status !== "SUCCESS") {
      throw new Error("Transaction failed on-chain (status " + receipt.status + "). See <a href=\"" + expertTxUrl(hash) + "\" target=\"_blank\" rel=\"noopener\">Stellar Expert</a>.");
    }
    return { hash: hash, receipt: receipt };
  }

  async function pollTransaction(hash) {
    for (var i = 0; i < 30; i++) {
      var res;
      try {
        res = await getRpc().getTransaction(hash);
      } catch (e) {
        // stellar-sdk 13.3.0 cannot decode the current testnet's tx meta
        // ("Bad union switch: 4") once the tx is found — fall back to
        // Horizon for the status instead.
        res = await horizonTxStatus(hash);
        if (res) return res;
        await new Promise(function (r) { setTimeout(r, 1000); });
        continue;
      }
      if (res.status !== "NOT_FOUND") return res;
      await new Promise(function (r) { setTimeout(r, 1000); });
    }
    throw new Error("Timed out waiting for transaction confirmation.");
  }

  /** Tx status via Horizon (used when Soroban RPC getTransaction cannot
   * decode the result meta). Returns {status} or null when not found yet. */
  async function horizonTxStatus(hash) {
    try {
      var tx = await getHorizon().transactions().transaction(hash).call();
      return { status: tx.successful ? "SUCCESS" : "FAILED" };
    } catch (e) {
      return null;
    }
  }

  async function refreshLatestLedger() {
    try {
      var res = await getRpc().getLatestLedger();
      latestLedger = res.sequence;
    } catch (e) { /* best-effort */ }
  }

  /* ------------------------------------------------------------------ */
  /* Wallet                                                              */
  /* ------------------------------------------------------------------ */

  function freighterAvailable() {
    return !!(window.freighterApi && typeof window.freighterApi.getPublicKey === "function");
  }

  async function connectFreighter() {
    if (!freighterAvailable()) {
      logErr("Freighter is not installed or not detected. Install the Freighter extension, or use the testnet secret-key demo fallback below.");
      return;
    }
    try {
      var pubkey = await window.freighterApi.getPublicKey();
      if (!pubkey) throw new Error("Freighter returned no public key.");
      setWallet({ type: "freighter", publicKey: pubkey });
      logOk("Connected via Freighter: <a href=\"" + expertAccountUrl(pubkey) + "\" target=\"_blank\" rel=\"noopener\">" + escapeHtml(shortAddr(pubkey)) + "</a>");
      await afterWalletConnected();
    } catch (e) {
      logErr("Freighter connect failed: " + escapeHtml(e.message || String(e)));
    }
  }

  function connectSecretKey() {
    var secret = $("secret-key").value.trim();
    if (!secret) { logErr("Paste a testnet secret key (starting with S) first."); return; }
    try {
      if (!S.StrKey.isValidEd25519SecretSeed(secret)) {
        throw new Error("That does not look like a valid Stellar secret key.");
      }
      var kp = S.Keypair.fromSecret(secret);
      setWallet({ type: "secret", publicKey: kp.publicKey(), keypair: kp });
      $("secret-key").value = "";
      logOk("Demo wallet connected (testnet secret key, memory only): " + escapeHtml(shortAddr(kp.publicKey())));
      afterWalletConnected();
    } catch (e) {
      logErr("Testnet key rejected: " + escapeHtml(e.message || String(e)));
    }
  }

  function setWallet(w) {
    wallet = w;
    var status = $("wallet-status");
    status.textContent = "Connected: " + shortAddr(w.publicKey) + (w.type === "secret" ? " (testnet key)" : " (Freighter)");
    status.classList.add("connected");
    $("btn-disconnect").hidden = false;
    $("btn-freighter").disabled = true;
    $("btn-secret").disabled = true;
    $("secret-key").disabled = true;
  }

  function disconnectWallet() {
    wallet = null;
    var status = $("wallet-status");
    status.textContent = "Not connected";
    status.classList.remove("connected");
    $("btn-disconnect").hidden = true;
    $("btn-freighter").disabled = false;
    $("btn-secret").disabled = false;
    $("secret-key").disabled = false;
    $("wallet-balance").textContent = "";
    $("escrows-list").innerHTML = "<p class=\"muted\">Connect a wallet to load your escrows.</p>";
    logInfo("Wallet disconnected.");
  }

  async function afterWalletConnected() {
    refreshBalance();
    loadEscrows();
  }

  async function refreshBalance() {
    if (!wallet) return;
    try {
      var account = await getHorizon().loadAccount(wallet.publicKey);
      var native = account.balances.find(function (b) { return b.asset_type === "native"; });
      $("wallet-balance").textContent = native
        ? "Balance: " + native.balance + " XLM (testnet)"
        : "Balance: account has no native XLM balance.";
    } catch (e) {
      $("wallet-balance").innerHTML = "Balance: account not funded yet — <a href=\"" + escapeHtml(CFG.friendbot + "?addr=" + encodeURIComponent(wallet.publicKey)) + "\" target=\"_blank\" rel=\"noopener\">fund via Friendbot ↗</a>.";
    }
  }

  /* ------------------------------------------------------------------ */
  /* Marketplace                                                         */
  /* ------------------------------------------------------------------ */

  async function loadServices() {
    var list = $("services-list");
    if (!contractDeployed()) {
      list.innerHTML = "<p class=\"muted\">Contract not deployed yet — the marketplace will list services here once a real contract ID is set in <code>config.js</code>.</p>";
      return;
    }
    list.innerHTML = "<p class=\"muted\">Loading services…</p>";
    try {
      var ids = await callRead("list_services", []);
      if (!ids || ids.length === 0) {
        list.innerHTML = "<p class=\"muted\">No services registered yet. Be the first — register one below.</p>";
        return;
      }
      var results = await Promise.all(ids.map(function (id) {
        return callRead("get_service", [S.nativeToScVal(Number(id), "u64")])
          .then(function (svc) { return { ok: true, svc: svc }; })
          .catch(function (e) { return { ok: false, id: id, err: e }; });
      }));
      list.innerHTML = "";
      results.forEach(function (r) {
        if (!r.ok) {
          var err = document.createElement("p");
          err.className = "muted";
          err.textContent = "Could not load service " + r.id + ": " + (r.err.message || r.err);
          list.appendChild(err);
          return;
        }
        list.appendChild(renderService(r.svc));
      });
    } catch (e) {
      list.innerHTML = "<p class=\"muted\">Could not load services: " + escapeHtml(e.message || String(e)) + "</p>";
      logErr("Failed to load services: " + escapeHtml(e.message || String(e)));
    }
  }

  function renderService(svc) {
    var div = document.createElement("div");
    div.className = "service-card";
    var isOwn = wallet && wallet.publicKey === svc.provider;
    div.innerHTML =
      "<h3>" + escapeHtml(svc.name) + "</h3>" +
      "<p>" + escapeHtml(svc.description) + "</p>" +
      "<p class=\"price\">" + escapeHtml(stroopsToXlm(svc.price)) + " XLM / call</p>" +
      "<p class=\"provider\">Provider: <a href=\"" + expertAccountUrl(svc.provider) + "\" target=\"_blank\" rel=\"noopener\">" + escapeHtml(shortAddr(svc.provider)) + "</a>" +
      (isOwn ? " (you)" : "") + "</p>" +
      "<p><span class=\"badge " + (svc.active ? "badge-active" : "badge-inactive") + "\">" + (svc.active ? "Active" : "Inactive") + "</span>" +
      " <span class=\"muted small\">Service #" + escapeHtml(String(svc.id)) + "</span></p>" +
      "<div class=\"card-actions\">" +
      "<label class=\"muted small\" style=\"font-weight:400\">Timeout (ledgers, 10–17280) " +
      "<input type=\"number\" class=\"pay-timeout\" min=\"10\" max=\"17280\" value=\"100\"></label>" +
      "<button class=\"btn btn-primary pay-btn\" type=\"button\">Pay</button>" +
      "</div>";
    var payBtn = div.querySelector(".pay-btn");
    payBtn.disabled = !svc.active || !wallet;
    payBtn.title = !wallet
      ? "Connect a wallet first"
      : (!svc.active ? "Service is inactive" : "Pay " + stroopsToXlm(svc.price) + " XLM into escrow");
    payBtn.addEventListener("click", function () {
      var timeout = parseInt(div.querySelector(".pay-timeout").value, 10);
      payForService(svc, timeout);
    });
    return div;
  }

  async function payForService(svc, timeoutLedgers) {
    if (!wallet) { logErr("Connect a wallet first."); return; }
    if (!timeoutLedgers || timeoutLedgers < 10 || timeoutLedgers > 17280) {
      logErr("Timeout must be between 10 and 17280 ledgers.");
      return;
    }
    logInfo("Paying " + stroopsToXlm(svc.price) + " XLM for service #" + svc.id + " (" + escapeHtml(svc.name) + ")…");
    try {
      // The buyer must first approve this contract as spender on the native
      // XLM token contract (standard transfer_from flow) — otherwise pay
      // fails on-chain with an insufficient-allowance error.
      await refreshLatestLedger();
      if (latestLedger === null) throw new Error("Could not read the current ledger — try again.");
      var liveUntil = latestLedger + 20000;
      await callWrite("approve", [
        toScValAddress(wallet.publicKey),
        toScValAddress(CFG.contractId),
        toScValI128(svc.price),
        toScValU32(liveUntil),
      ], CFG.nativeToken);
      logInfo("Approved " + stroopsToXlm(svc.price) + " XLM for escrow. Paying…");
      var res = await callWrite("pay", [
        toScValAddress(wallet.publicKey),
        S.nativeToScVal(Number(svc.id), "u64"),
        toScValU32(timeoutLedgers),
      ]);
      logOk("Payment funded — escrow created for service #" + svc.id + ". Tx: <a href=\"" + expertTxUrl(res.hash) + "\" target=\"_blank\" rel=\"noopener\">" + escapeHtml(shortAddr(res.hash)) + "</a>");
      loadEscrows();
      loadEvents();
    } catch (e) {
      logErr("Payment failed: " + e.message);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Register service                                                    */
  /* ------------------------------------------------------------------ */

  async function registerService(event) {
    event.preventDefault();
    if (!wallet) { logErr("Connect a wallet first — the registering account becomes the provider."); return; }
    var name = $("reg-name").value.trim();
    var desc = $("reg-desc").value.trim();
    var priceStr = $("reg-price").value.trim();
    if (name.length === 0 || name.length > 64) { logErr("Name must be 1–64 characters."); return; }
    if (desc.length === 0 || desc.length > 280) { logErr("Description must be 1–280 characters."); return; }
    var price;
    try {
      price = xlmToStroops(priceStr);
    } catch (e) { logErr("Invalid price."); return; }
    if (price <= 0n) { logErr("Price must be greater than 0 XLM."); return; }
    logInfo("Registering service \"" + escapeHtml(name) + "\" at " + escapeHtml(priceStr) + " XLM/call…");
    try {
      var res = await callWrite("register_service", [
        toScValAddress(wallet.publicKey),
        S.nativeToScVal(name, "string"),
        S.nativeToScVal(desc, "string"),
        toScValI128(price),
      ]);
      logOk("Service registered. Tx: <a href=\"" + expertTxUrl(res.hash) + "\" target=\"_blank\" rel=\"noopener\">" + escapeHtml(shortAddr(res.hash)) + "</a>");
      event.target.reset();
      loadServices();
      loadEvents();
    } catch (e) {
      logErr("Registration failed: " + e.message);
    }
  }

  /* ------------------------------------------------------------------ */
  /* My escrows                                                          */
  /* ------------------------------------------------------------------ */

  async function loadEscrows() {
    var list = $("escrows-list");
    if (!wallet) {
      list.innerHTML = "<p class=\"muted\">Connect a wallet to load your escrows.</p>";
      return;
    }
    if (!contractDeployed()) {
      list.innerHTML = "<p class=\"muted\">Contract not deployed yet — your escrows will appear here once a real contract ID is set in <code>config.js</code>.</p>";
      return;
    }
    list.innerHTML = "<p class=\"muted\">Loading escrows…</p>";
    try {
      await refreshLatestLedger();
      var fn = escrowRole === "buyer" ? "list_payments_by_buyer" : "list_payments_by_provider";
      var ids = await callRead(fn, [toScValAddress(wallet.publicKey)]);
      if (!ids || ids.length === 0) {
        list.innerHTML = "<p class=\"muted\">No payments found as " + escrowRole + " yet.</p>";
        return;
      }
      var results = await Promise.all(ids.map(function (id) {
        return callRead("get_payment", [S.nativeToScVal(Number(id), "u64")])
          .then(function (p) { return { ok: true, p: p }; })
          .catch(function (e) { return { ok: false, id: id, err: e }; });
      }));
      list.innerHTML = "";
      results.forEach(function (r) {
        if (!r.ok) {
          var err = document.createElement("p");
          err.className = "muted";
          err.textContent = "Could not load payment " + r.id + ": " + (r.err.message || r.err);
          list.appendChild(err);
          return;
        }
        list.appendChild(renderPayment(r.p));
      });
    } catch (e) {
      list.innerHTML = "<p class=\"muted\">Could not load escrows: " + escapeHtml(e.message || String(e)) + "</p>";
      logErr("Failed to load escrows: " + escapeHtml(e.message || String(e)));
    }
  }

  function renderPayment(p) {
    var div = document.createElement("div");
    div.className = "payment-card";
    var st = statusText(p.status);
    var badgeClass = st === "Funded" ? "badge-funded" : st === "Released" ? "badge-released" : "badge-refunded";
    var isBuyer = wallet && wallet.publicKey === p.buyer;
    var isProvider = wallet && wallet.publicKey === p.provider;
    var pastDeadline = latestLedger !== null && Number(p.deadline) <= latestLedger;
    var funded = st === "Funded";

    var deadlineNote;
    if (latestLedger === null) {
      deadlineNote = "Deadline: ledger " + escapeHtml(String(p.deadline));
    } else if (pastDeadline) {
      deadlineNote = "Deadline: ledger " + escapeHtml(String(p.deadline)) + " — <strong>passed</strong> (current ledger " + latestLedger + ")";
    } else {
      deadlineNote = "Deadline: ledger " + escapeHtml(String(p.deadline)) + " (" + (Number(p.deadline) - latestLedger) + " ledgers left)";
    }

    div.innerHTML =
      "<h3>Payment #" + escapeHtml(String(p.id)) + " <span class=\"badge " + badgeClass + "\">" + escapeHtml(st) + "</span></h3>" +
      "<p>Service #" + escapeHtml(String(p.service_id)) + " &middot; <span class=\"price\">" + escapeHtml(stroopsToXlm(p.amount)) + " XLM</span></p>" +
      "<p class=\"provider\">Buyer: " + escapeHtml(shortAddr(p.buyer)) + (isBuyer ? " (you)" : "") + "<br>" +
      "Provider: " + escapeHtml(shortAddr(p.provider)) + (isProvider ? " (you)" : "") + "</p>" +
      "<p class=\"small\">" + deadlineNote + "<br>Created at ledger " + escapeHtml(String(p.created_ledger)) + "</p>" +
      "<div class=\"card-actions\">" +
      "<button class=\"btn btn-primary release-btn\" type=\"button\">Release to provider</button>" +
      "<button class=\"btn btn-danger refund-btn\" type=\"button\">Refund to buyer</button>" +
      "</div>" +
      "<p class=\"muted small\">Release: provider or buyer, while funded. Refund: provider anytime, or buyer after the deadline.</p>";

    var releaseBtn = div.querySelector(".release-btn");
    var refundBtn = div.querySelector(".refund-btn");
    releaseBtn.disabled = !funded || (!isBuyer && !isProvider);
    releaseBtn.title = !funded ? "Payment already settled" : ((!isBuyer && !isProvider) ? "Only the buyer or provider can release" : "Release escrow to the provider");
    // Buyer may refund only after the deadline; provider may refund anytime.
    var canRefund = funded && (isProvider || (isBuyer && pastDeadline));
    refundBtn.disabled = !canRefund;
    refundBtn.title = !funded
      ? "Payment already settled"
      : (isProvider ? "Refund escrow to the buyer (provider, anytime)"
        : (isBuyer ? (pastDeadline ? "Refund escrow to yourself (deadline passed)" : "Buyer refund unlocks after the deadline")
          : "Only the buyer or provider can refund"));
    releaseBtn.addEventListener("click", function () { settlePayment("release", p); });
    refundBtn.addEventListener("click", function () { settlePayment("refund", p); });
    return div;
  }

  async function settlePayment(action, p) {
    if (!wallet) { logErr("Connect a wallet first."); return; }
    logInfo((action === "release" ? "Releasing" : "Refunding") + " payment #" + p.id + " (" + stroopsToXlm(p.amount) + " XLM)…");
    try {
      var res = await callWrite(action, [toScValAddress(wallet.publicKey), S.nativeToScVal(Number(p.id), "u64")]);
      logOk("Payment #" + p.id + " " + (action === "release" ? "released to the provider" : "refunded to the buyer") +
        ". Tx: <a href=\"" + expertTxUrl(res.hash) + "\" target=\"_blank\" rel=\"noopener\">" + escapeHtml(shortAddr(res.hash)) + "</a>");
      loadEscrows();
      loadEvents();
    } catch (e) {
      logErr((action === "release" ? "Release" : "Refund") + " failed: " + e.message);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Activity log (contract events via Soroban RPC, best-effort)         */
  /* ------------------------------------------------------------------ */

  function decodeScVal(raw) {
    try {
      if (typeof raw === "string") return normalize(S.scValToNative(S.xdr.ScVal.fromXDR(raw, "base64")));
      return normalize(S.scValToNative(raw));
    } catch (e) {
      return null;
    }
  }

  async function loadEvents() {
    var list = $("events-list");
    if (!contractDeployed()) {
      list.innerHTML = "<li class=\"muted\">Contract not deployed yet — events will appear here once a real contract ID is set in <code>config.js</code>.</li>";
      return;
    }
    list.innerHTML = "<li class=\"muted\">Loading events…</li>";
    try {
      var latest = await getRpc().getLatestLedger();
      var startLedger = Math.max(1, latest.sequence - 5000);
      var res = await getRpc().getEvents({
        startLedger: startLedger,
        filters: [{ type: "contract", contractIds: [CFG.contractId] }],
      });
      var events = (res.events || []).slice(-20).reverse();
      if (events.length === 0) {
        list.innerHTML = "<li class=\"muted\">No OrbitPay events in the last 5,000 ledgers. Register a service or make a payment and they will show up here.</li>";
        return;
      }
      list.innerHTML = "";
      events.forEach(function (ev) {
        var li = document.createElement("li");
        var topic = null;
        if (Array.isArray(ev.topic) && ev.topic.length > 0) topic = decodeScVal(ev.topic[0]);
        var value = ev.value !== undefined ? decodeScVal(ev.value) : null;
        var topicLabel = typeof topic === "string" ? topic : "contract event";
        var time = ev.ledgerClosedAt ? new Date(ev.ledgerClosedAt * 1000).toLocaleString() : "";
        li.innerHTML = "<span class=\"event-topic\">" + escapeHtml(topicLabel) + "</span>" +
          (value !== null && value !== undefined ? " — " + escapeHtml(JSON.stringify(value)) : "") +
          " <span class=\"muted small\">(ledger " + escapeHtml(String(ev.ledger)) + (time ? ", " + escapeHtml(time) : "") + ")</span>";
        list.appendChild(li);
      });
    } catch (e) {
      list.innerHTML = "<li class=\"muted\">Could not load events: " + escapeHtml(e.message || String(e)) + " (best-effort — the rest of the app still works).</li>";
    }
  }

  /* ------------------------------------------------------------------ */
  /* Init                                                                */
  /* ------------------------------------------------------------------ */

  async function init() {
    if (!sdkReady()) await loadSdkFromCdn();
    // Header: contract ID + Stellar Expert link.
    $("contract-id").textContent = CFG.contractId || "—";
    $("contract-id").title = CFG.contractId || "";
    var expertLink = $("expert-contract-link");
    if (contractDeployed()) {
      expertLink.href = CFG.stellarExpert + "/contract/" + CFG.contractId;
    } else {
      expertLink.href = CFG.stellarExpert;
      expertLink.textContent = "Stellar Expert ↗";
    }
    $("friendbot-link").href = CFG.friendbot;
    $("copy-contract").addEventListener("click", function () {
      var id = CFG.contractId || "";
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(id).then(function () {
          logInfo("Contract ID copied to clipboard.");
        }, function () { logErr("Could not copy contract ID."); });
      } else {
        logInfo("Contract ID: " + escapeHtml(id));
      }
    });

    if (!sdkReady()) {
      $("sdk-banner").hidden = false;
    } else if (!contractDeployed()) {
      $("demo-banner").hidden = false;
      logInfo("Demo mode: contract ID in config.js is still the placeholder. Set the real testnet contract ID to enable on-chain actions.");
    }

    if (!freighterAvailable()) {
      $("btn-freighter").title = "Freighter extension not detected — install it or use the testnet key fallback.";
    }

    $("btn-freighter").addEventListener("click", connectFreighter);
    $("btn-secret").addEventListener("click", connectSecretKey);
    $("secret-key").addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); connectSecretKey(); }
    });
    $("btn-disconnect").addEventListener("click", disconnectWallet);
    $("register-form").addEventListener("submit", registerService);
    $("btn-refresh-services").addEventListener("click", loadServices);
    $("btn-refresh-escrows").addEventListener("click", loadEscrows);
    $("btn-refresh-events").addEventListener("click", loadEvents);

    $("tab-buyer").addEventListener("click", function () { setEscrowRole("buyer"); });
    $("tab-provider").addEventListener("click", function () { setEscrowRole("provider"); });

    loadServices();
    loadEvents();
    refreshLatestLedger();
  }

  function setEscrowRole(role) {
    escrowRole = role;
    $("tab-buyer").classList.toggle("active", role === "buyer");
    $("tab-provider").classList.toggle("active", role === "provider");
    $("tab-buyer").setAttribute("aria-selected", role === "buyer" ? "true" : "false");
    $("tab-provider").setAttribute("aria-selected", role === "provider" ? "true" : "false");
    loadEscrows();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
