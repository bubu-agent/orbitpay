//! OrbitPay — x402-style pay-per-call payment facilitator for AI agents.
//!
//! A provider registers a service with a per-call price in native XLM.
//! A buyer pays; funds are escrowed in this contract and released to the
//! provider when delivery is attested (`release`), or refunded to the buyer
//! if the deadline passes without delivery (`refund`).
//!
//! Token: native XLM via the Stellar Asset Contract (standard Soroban token
//! interface). The token contract address is set once at deploy time via
//! `init` — on Stellar testnet/mainnet the native-asset contract is
//! `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`.
//!
//! All amounts are stroops (i128). 1 XLM = 10_000_000 stroops.

#![no_std]
use soroban_sdk::{
    contract, contractimpl, contracttype, Address, Env, String, Symbol, Vec,
};
use soroban_sdk::token::Client as TokenClient;

/// Timeout bounds for `pay`, in ledgers (DESIGN.md: clamped to 10..=17280).
pub const MIN_TIMEOUT_LEDGERS: u32 = 10;
pub const MAX_TIMEOUT_LEDGERS: u32 = 17280;
/// Max lengths (DESIGN.md).
pub const MAX_NAME_LEN: u32 = 64;
pub const MAX_DESC_LEN: u32 = 280;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PaymentStatus {
    Funded,
    Released,
    Refunded,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Service {
    pub id: u64,
    pub provider: Address,
    pub name: String,
    pub description: String,
    pub price: i128, // stroops
    pub active: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Payment {
    pub id: u64,
    pub service_id: u64,
    pub buyer: Address,
    pub provider: Address,
    pub amount: i128, // stroops, == service price at pay time
    pub status: PaymentStatus,
    pub deadline: u32, // ledger sequence after which refund is allowed
    pub created_ledger: u32,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    /// Stored once by `init`: the token contract (native XLM SAC).
    Token,
    NextServiceId,
    NextPaymentId,
    Service(u64),
    Payment(u64),
    /// All service ids, ascending.
    ServiceIds,
    /// Payment ids per buyer.
    BuyerPayments(Address),
    /// Payment ids per provider.
    ProviderPayments(Address),
}

fn token_client(env: &Env) -> TokenClient<'_> {
    let token: Address = env
        .storage()
        .instance()
        .get(&DataKey::Token)
        .expect("contract not initialized: call init(token) first");
    TokenClient::new(env, &token)
}

fn next_id(env: &Env, key: &DataKey) -> u64 {
    let id: u64 = env.storage().persistent().get(key).unwrap_or(1);
    env.storage().persistent().set(key, &(id + 1));
    id
}

fn get_service(env: &Env, id: u64) -> Service {
    env.storage()
        .persistent()
        .get(&DataKey::Service(id))
        .expect("service not found")
}

fn get_payment(env: &Env, id: u64) -> Payment {
    env.storage()
        .persistent()
        .get(&DataKey::Payment(id))
        .expect("payment not found")
}

fn push_id(env: &Env, key: &DataKey, id: u64) {
    let mut ids: Vec<u64> = env
        .storage()
        .persistent()
        .get(key)
        .unwrap_or(Vec::new(env));
    ids.push_back(id);
    env.storage().persistent().set(key, &ids);
}

#[contract]
pub struct OrbitPay;

#[contractimpl]
impl OrbitPay {
    /// One-time setup: store the payment token contract address.
    /// Must be called once after deploy, before any other function.
    /// Panics if already initialized.
    pub fn init(env: Env, token: Address) {
        if env.storage().instance().has(&DataKey::Token) {
            panic!("already initialized");
        }
        env.storage().instance().set(&DataKey::Token, &token);
    }

    /// Register a service. Returns the new service id (starts at 1).
    /// Validates price > 0, name <= 64 chars, description <= 280 chars.
    pub fn register_service(
        env: Env,
        provider: Address,
        name: String,
        description: String,
        price: i128,
    ) -> u64 {
        provider.require_auth();
        if price <= 0 {
            panic!("price must be positive");
        }
        if name.len() > MAX_NAME_LEN {
            panic!("name too long (max 64 chars)");
        }
        if description.len() > MAX_DESC_LEN {
            panic!("description too long (max 280 chars)");
        }

        let id = next_id(&env, &DataKey::NextServiceId);
        let service = Service {
            id,
            provider: provider.clone(),
            name,
            description,
            price,
            active: true,
        };
        env.storage()
            .persistent()
            .set(&DataKey::Service(id), &service);
        push_id(&env, &DataKey::ServiceIds, id);

        env.events().publish(
            (Symbol::new(&env, "service_registered"),),
            (id, provider, price),
        );
        id
    }

    /// Fetch a service by id. Panics if missing.
    pub fn get_service(env: Env, id: u64) -> Service {
        get_service(&env, id)
    }

    /// All service ids, ascending.
    pub fn list_services(env: Env) -> Vec<u64> {
        env.storage()
            .persistent()
            .get(&DataKey::ServiceIds)
            .unwrap_or(Vec::new(&env))
    }

    /// Toggle a service's availability. Only its provider may call this.
    pub fn set_service_active(env: Env, provider: Address, id: u64, active: bool) {
        provider.require_auth();
        let mut service = get_service(&env, id);
        if service.provider != provider {
            panic!("only the service provider can change availability");
        }
        service.active = active;
        env.storage()
            .persistent()
            .set(&DataKey::Service(id), &service);
    }

    /// Pay for one call of a service. Escrows `price` XLM in the contract.
    /// The buyer must first `approve` this contract as spender on the token
    /// contract (standard `transfer_from` flow).
    /// `timeout_ledgers` is clamped to 10..=17280. Returns the payment id.
    pub fn pay(env: Env, buyer: Address, service_id: u64, timeout_ledgers: u32) -> u64 {
        buyer.require_auth();
        let service = get_service(&env, service_id);
        if !service.active {
            panic!("service is not active");
        }
        let timeout = timeout_ledgers.clamp(MIN_TIMEOUT_LEDGERS, MAX_TIMEOUT_LEDGERS);
        let created = env.ledger().sequence();
        let deadline = created + timeout;

        // Escrow: pull the price from the buyer into this contract.
        let token = token_client(&env);
        token.transfer_from(
            &env.current_contract_address(),
            &buyer,
            &env.current_contract_address(),
            &service.price,
        );

        let id = next_id(&env, &DataKey::NextPaymentId);
        let payment = Payment {
            id,
            service_id,
            buyer: buyer.clone(),
            provider: service.provider.clone(),
            amount: service.price,
            status: PaymentStatus::Funded,
            deadline,
            created_ledger: created,
        };
        env.storage()
            .persistent()
            .set(&DataKey::Payment(id), &payment);
        push_id(&env, &DataKey::BuyerPayments(buyer.clone()), id);
        push_id(&env, &DataKey::ProviderPayments(service.provider), id);

        env.events().publish(
            (Symbol::new(&env, "payment_funded"),),
            (id, service_id, buyer, service.price, deadline),
        );
        id
    }

    /// Release escrow to the provider. Callable by the provider OR the
    /// buyer (delivery attested). Payment must be Funded.
    pub fn release(env: Env, caller: Address, payment_id: u64) {
        caller.require_auth();
        let mut payment = get_payment(&env, payment_id);
        if payment.status != PaymentStatus::Funded {
            panic!("payment is not funded");
        }
        if caller != payment.provider && caller != payment.buyer {
            panic!("only the provider or the buyer can release");
        }

        let token = token_client(&env);
        token.transfer(
            &env.current_contract_address(),
            &payment.provider,
            &payment.amount,
        );

        payment.status = PaymentStatus::Released;
        env.storage()
            .persistent()
            .set(&DataKey::Payment(payment_id), &payment);

        env.events().publish(
            (Symbol::new(&env, "payment_released"),),
            (payment_id, payment.provider, payment.amount),
        );
    }

    /// Refund escrow to the buyer. Callable by the buyer only after the
    /// deadline, or by the provider at any time (voluntary refund).
    /// Payment must be Funded.
    pub fn refund(env: Env, caller: Address, payment_id: u64) {
        caller.require_auth();
        let mut payment = get_payment(&env, payment_id);
        if payment.status != PaymentStatus::Funded {
            panic!("payment is not funded");
        }
        if caller == payment.provider {
            // Provider may voluntarily refund at any time.
        } else if caller == payment.buyer {
            if env.ledger().sequence() < payment.deadline {
                panic!("refund not yet available: deadline has not passed");
            }
        } else {
            panic!("only the buyer or the provider can refund");
        }

        let token = token_client(&env);
        token.transfer(
            &env.current_contract_address(),
            &payment.buyer,
            &payment.amount,
        );

        payment.status = PaymentStatus::Refunded;
        env.storage()
            .persistent()
            .set(&DataKey::Payment(payment_id), &payment);

        env.events().publish(
            (Symbol::new(&env, "payment_refunded"),),
            (payment_id, payment.buyer, payment.amount),
        );
    }

    /// Fetch a payment by id. Panics if missing.
    pub fn get_payment(env: Env, id: u64) -> Payment {
        get_payment(&env, id)
    }

    /// Payment ids for a buyer.
    pub fn list_payments_by_buyer(env: Env, buyer: Address) -> Vec<u64> {
        env.storage()
            .persistent()
            .get(&DataKey::BuyerPayments(buyer))
            .unwrap_or(Vec::new(&env))
    }

    /// Payment ids for a provider.
    pub fn list_payments_by_provider(env: Env, provider: Address) -> Vec<u64> {
        env.storage()
            .persistent()
            .get(&DataKey::ProviderPayments(provider))
            .unwrap_or(Vec::new(&env))
    }
}

mod test;
