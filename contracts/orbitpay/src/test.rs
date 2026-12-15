#![cfg(test)]

use super::*;
use soroban_sdk::testutils::{Address as _, Events as _, Ledger as _};
use soroban_sdk::token::StellarAssetClient;
use soroban_sdk::xdr::{ContractEventBody, ScVal};
use soroban_sdk::{vec, Env, String, TryFromVal};

const PRICE: i128 = 20_000_000; // 2 XLM in stroops

struct Setup {
    env: Env,
    client: OrbitPayClient<'static>,
    token: StellarAssetClient<'static>,
    token_address: Address,
    contract_id: Address,
    provider: Address,
    buyer: Address,
    stranger: Address,
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let asset = env.register_stellar_asset_contract_v2(admin);
    let token_address = asset.address();
    let token = StellarAssetClient::new(&env, &token_address);

    let contract_id = env.register(OrbitPay, ());
    let client = OrbitPayClient::new(&env, &contract_id);
    client.init(&token_address);

    let provider = Address::generate(&env);
    let buyer = Address::generate(&env);
    let stranger = Address::generate(&env);
    token.mint(&buyer, &1_000_000_000);

    Setup {
        env,
        client,
        token,
        token_address,
        contract_id,
        provider,
        buyer,
        stranger,
    }
}

fn register_demo(s: &Setup) -> u64 {
    s.client.register_service(
        &s.provider,
        &String::from_str(&s.env, "Sentiment Analysis API"),
        &String::from_str(&s.env, "Per-call sentiment scoring for agent text"),
        &PRICE,
    )
}

/// Buyer approves the contract to pull `amount`, then pays. Returns payment id.
fn pay(s: &Setup, service_id: u64, timeout: u32) -> u64 {
    s.token.approve(
        &s.buyer,
        &s.contract_id,
        &PRICE,
        &1_000_000, // expiration ledger
    );
    s.client.pay(&s.buyer, &service_id, &timeout)
}

#[test]
fn test_init_twice_fails() {
    let s = setup();
    let result = s.client.try_init(&s.token_address);
    assert!(result.is_err(), "second init must fail");
}

#[test]
fn test_register_and_get_service() {
    let s = setup();
    let id = register_demo(&s);
    assert_eq!(id, 1);

    let svc = s.client.get_service(&id);
    assert_eq!(svc.id, 1);
    assert_eq!(svc.provider, s.provider);
    assert_eq!(svc.name, String::from_str(&s.env, "Sentiment Analysis API"));
    assert_eq!(svc.price, PRICE);
    assert!(svc.active);

    // Second service gets id 2; list is ascending.
    let id2 = s.client.register_service(
        &s.provider,
        &String::from_str(&s.env, "Translation API"),
        &String::from_str(&s.env, "Translate text"),
        &5_000_000,
    );
    assert_eq!(id2, 2);
    assert_eq!(s.client.list_services(), vec![&s.env, 1u64, 2u64]);
}

#[test]
fn test_register_zero_price_fails() {
    let s = setup();
    let r = s.client.try_register_service(
        &s.provider,
        &String::from_str(&s.env, "Free API"),
        &String::from_str(&s.env, "free"),
        &0,
    );
    assert!(r.is_err());
}

#[test]
fn test_register_negative_price_fails() {
    let s = setup();
    let r = s.client.try_register_service(
        &s.provider,
        &String::from_str(&s.env, "Bad API"),
        &String::from_str(&s.env, "bad"),
        &-1,
    );
    assert!(r.is_err());
}

#[test]
fn test_register_name_too_long_fails() {
    let s = setup();
    let long_name = "a".repeat(65);
    let r = s.client.try_register_service(
        &s.provider,
        &String::from_str(&s.env, &long_name),
        &String::from_str(&s.env, "desc"),
        &PRICE,
    );
    assert!(r.is_err());
}

#[test]
fn test_register_description_too_long_fails() {
    let s = setup();
    let long_desc = "a".repeat(281);
    let r = s.client.try_register_service(
        &s.provider,
        &String::from_str(&s.env, "name"),
        &String::from_str(&s.env, &long_desc),
        &PRICE,
    );
    assert!(r.is_err());
}

#[test]
fn test_get_missing_service_fails() {
    let s = setup();
    assert!(s.client.try_get_service(&999).is_err());
}

#[test]
fn test_pay_escrows_funds() {
    let s = setup();
    let svc_id = register_demo(&s);

    let buyer_before = s.token.balance(&s.buyer);
    let pid = pay(&s, svc_id, 100);
    assert_eq!(pid, 1);

    // Buyer paid exactly the price; contract holds it in escrow.
    assert_eq!(s.token.balance(&s.buyer), buyer_before - PRICE);
    assert_eq!(s.token.balance(&s.contract_id), PRICE);

    let p = s.client.get_payment(&pid);
    assert_eq!(p.service_id, svc_id);
    assert_eq!(p.buyer, s.buyer);
    assert_eq!(p.provider, s.provider);
    assert_eq!(p.amount, PRICE);
    assert_eq!(p.status, PaymentStatus::Funded);
    assert_eq!(p.deadline, p.created_ledger + 100);

    assert_eq!(
        s.client.list_payments_by_buyer(&s.buyer),
        vec![&s.env, 1u64]
    );
    assert_eq!(
        s.client.list_payments_by_provider(&s.provider),
        vec![&s.env, 1u64]
    );
    assert!(s
        .client
        .list_payments_by_buyer(&s.stranger)
        .is_empty());
}

#[test]
fn test_pay_timeout_clamped() {
    let s = setup();
    let svc_id = register_demo(&s);

    // Below minimum clamps to 10.
    let p1 = pay(&s, svc_id, 5);
    let payment1 = s.client.get_payment(&p1);
    assert_eq!(
        payment1.deadline,
        payment1.created_ledger + MIN_TIMEOUT_LEDGERS
    );

    // Above maximum clamps to 17280.
    let p2 = pay(&s, svc_id, 99_999);
    let payment2 = s.client.get_payment(&p2);
    assert_eq!(
        payment2.deadline,
        payment2.created_ledger + MAX_TIMEOUT_LEDGERS
    );
}

#[test]
fn test_pay_missing_service_fails() {
    let s = setup();
    assert!(s.client.try_pay(&s.buyer, &999, &100).is_err());
}

#[test]
fn test_release_pays_provider() {
    let s = setup();
    let svc_id = register_demo(&s);
    let pid = pay(&s, svc_id, 100);

    let provider_before = s.token.balance(&s.provider);
    s.client.release(&s.provider, &pid);

    assert_eq!(s.token.balance(&s.provider), provider_before + PRICE);
    assert_eq!(s.token.balance(&s.contract_id), 0);
    assert_eq!(
        s.client.get_payment(&pid).status,
        PaymentStatus::Released
    );
}

#[test]
fn test_release_by_buyer_also_works() {
    let s = setup();
    let svc_id = register_demo(&s);
    let pid = pay(&s, svc_id, 100);

    // Buyer attesting delivery releases to the provider too.
    s.client.release(&s.buyer, &pid);
    assert_eq!(s.token.balance(&s.provider), PRICE);
    assert_eq!(
        s.client.get_payment(&pid).status,
        PaymentStatus::Released
    );
}

#[test]
fn test_release_by_stranger_fails() {
    let s = setup();
    let svc_id = register_demo(&s);
    let pid = pay(&s, svc_id, 100);
    assert!(s.client.try_release(&s.stranger, &pid).is_err());
    // Still funded afterwards.
    assert_eq!(
        s.client.get_payment(&pid).status,
        PaymentStatus::Funded
    );
}

#[test]
fn test_release_settled_payment_fails() {
    let s = setup();
    let svc_id = register_demo(&s);
    let pid = pay(&s, svc_id, 100);
    s.client.release(&s.provider, &pid);
    assert!(s.client.try_release(&s.provider, &pid).is_err());
    assert!(s.client.try_refund(&s.buyer, &pid).is_err());
}

#[test]
fn test_refund_after_deadline_returns_buyer_funds() {
    let s = setup();
    let svc_id = register_demo(&s);
    let pid = pay(&s, svc_id, 10);

    // Move past the deadline (keep the env's own protocol version etc.).
    let payment = s.client.get_payment(&pid);
    let mut info = s.env.ledger().get();
    info.sequence_number = payment.deadline + 1;
    s.env.ledger().set(info);

    let buyer_before = s.token.balance(&s.buyer);
    s.client.refund(&s.buyer, &pid);
    assert_eq!(s.token.balance(&s.buyer), buyer_before + PRICE);
    assert_eq!(s.token.balance(&s.contract_id), 0);
    assert_eq!(
        s.client.get_payment(&pid).status,
        PaymentStatus::Refunded
    );
}

#[test]
fn test_refund_before_deadline_fails_for_buyer() {
    let s = setup();
    let svc_id = register_demo(&s);
    let pid = pay(&s, svc_id, 100);
    assert!(s.client.try_refund(&s.buyer, &pid).is_err());
    assert_eq!(
        s.client.get_payment(&pid).status,
        PaymentStatus::Funded
    );
}

#[test]
fn test_refund_by_provider_anytime() {
    let s = setup();
    let svc_id = register_demo(&s);
    let pid = pay(&s, svc_id, 100); // deadline far in the future
    let buyer_before = s.token.balance(&s.buyer);
    s.client.refund(&s.provider, &pid); // voluntary refund, no wait
    assert_eq!(s.token.balance(&s.buyer), buyer_before + PRICE);
    assert_eq!(
        s.client.get_payment(&pid).status,
        PaymentStatus::Refunded
    );
}

#[test]
fn test_refund_by_stranger_fails() {
    let s = setup();
    let svc_id = register_demo(&s);
    let pid = pay(&s, svc_id, 100);
    assert!(s.client.try_refund(&s.stranger, &pid).is_err());
}

#[test]
fn test_refund_settled_payment_fails() {
    let s = setup();
    let svc_id = register_demo(&s);
    let pid = pay(&s, svc_id, 10);
    s.client.refund(&s.provider, &pid); // settle via refund
    assert!(s.client.try_refund(&s.provider, &pid).is_err());
    assert!(s.client.try_release(&s.provider, &pid).is_err());
}

#[test]
fn test_inactive_service_cannot_be_paid() {
    let s = setup();
    let svc_id = register_demo(&s);
    s.client.set_service_active(&s.provider, &svc_id, &false);
    assert!(!s.client.get_service(&svc_id).active);
    assert!(s.client.try_pay(&s.buyer, &svc_id, &100).is_err());

    // Reactivate: payment works again.
    s.client.set_service_active(&s.provider, &svc_id, &true);
    let pid = pay(&s, svc_id, 100);
    assert_eq!(pid, 1);
}

#[test]
fn test_set_service_active_by_non_provider_fails() {
    let s = setup();
    let svc_id = register_demo(&s);
    assert!(s
        .client
        .try_set_service_active(&s.stranger, &svc_id, &false)
        .is_err());
    assert!(s.client.get_service(&svc_id).active);
}

/// Extract the first topic symbol of each event from the last invocation.
fn event_topics(s: &Setup) -> Vec<Symbol> {
    let mut topics = Vec::new(&s.env);
    for e in s.env.events().all().events() {
        if let ContractEventBody::V0(v0) = &e.body {
            if let Some(ScVal::Symbol(sym)) = v0.topics.first() {
                if let Ok(symbol) = Symbol::try_from_val(&s.env, sym) {
                    topics.push_back(symbol);
                }
            }
        }
    }
    topics
}

#[test]
fn test_events_emitted() {
    let s = setup();
    let svc_id = register_demo(&s);
    assert!(event_topics(&s).contains(&Symbol::new(&s.env, "service_registered")));

    let pid = pay(&s, svc_id, 100);
    assert!(event_topics(&s).contains(&Symbol::new(&s.env, "payment_funded")));

    s.client.release(&s.provider, &pid);
    assert!(event_topics(&s).contains(&Symbol::new(&s.env, "payment_released")));

    // Refund emits payment_refunded.
    let pid2 = pay(&s, svc_id, 100);
    s.client.refund(&s.provider, &pid2);
    assert!(event_topics(&s).contains(&Symbol::new(&s.env, "payment_refunded")));
}
