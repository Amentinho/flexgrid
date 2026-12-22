extern crate std;

use super::*;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, IssuerFlags, Ledger as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, IntoVal,
};

const START: u64 = 1_000;
const DEADLINE: u64 = 2_000;
const DEPOSIT: i128 = 1_000_000_000; // 100 units at 7 decimals
const PRICE: i128 = 2_000_000; // 0.2 per kWh
const ID: u64 = 1;

struct Setup {
    env: Env,
    c: FlexEscrowClient<'static>,
    token: TokenClient<'static>,
    admin: StellarAssetClient<'static>,
    operator: Address,
    verifier: Address,
    ev: Address,
    boiler: Address,
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(START);
    let operator = Address::generate(&env);
    let verifier = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    sac.issuer().set_flag(IssuerFlags::RevocableFlag);
    let token = TokenClient::new(&env, &sac.address());
    let admin = StellarAssetClient::new(&env, &sac.address());
    admin.mint(&operator, &DEPOSIT);
    let id = env.register(FlexEscrow, (operator.clone(), verifier.clone()));
    let c = FlexEscrowClient::new(&env, &id);
    let ev = Address::generate(&env);
    let boiler = Address::generate(&env);
    Setup {
        env,
        c,
        token,
        admin,
        operator,
        verifier,
        ev,
        boiler,
    }
}

impl Setup {
    fn open(&self) {
        self.c.open(&ID, &self.token.address, &DEPOSIT, &DEADLINE);
    }

    /// EV commits 8 kWh, water heater 3 kWh.
    fn open_with_winners(&self) {
        self.open();
        self.c.record_winner(&ID, &self.ev, &PRICE, &8_000);
        self.c.record_winner(&ID, &self.boiler, &PRICE, &3_000);
    }

    fn saved(&self, ev_wh: u64, boiler_wh: u64) -> Vec<(Address, u64)> {
        vec![
            &self.env,
            (self.ev.clone(), ev_wh),
            (self.boiler.clone(), boiler_wh),
        ]
    }

    fn balances(&self) -> (i128, i128, i128, i128) {
        (
            self.token.balance(&self.ev),
            self.token.balance(&self.boiler),
            self.token.balance(&self.operator),
            self.token.balance(&self.c.address),
        )
    }
}

#[test]
fn open_moves_the_deposit_into_the_contract() {
    let s = setup();
    s.open();
    assert_eq!(s.balances(), (0, 0, 0, DEPOSIT));
    assert_eq!(s.c.roles(), (s.operator.clone(), s.verifier.clone()));
}

#[test]
fn settle_pays_kwh_times_price_and_returns_the_rest() {
    let s = setup();
    s.open_with_winners();
    s.c.settle(&ID, &s.saved(8_000, 3_000));
    assert_eq!(
        s.balances(),
        (16_000_000, 6_000_000, DEPOSIT - 22_000_000, 0)
    );
    assert_eq!(s.c.get_round(&ID).state, State::Settled);
}

#[test]
fn partial_and_zero_delivery() {
    let s = setup();
    s.open_with_winners();
    s.c.settle(&ID, &s.saved(4_000, 0));
    assert_eq!(s.balances(), (8_000_000, 0, DEPOSIT - 8_000_000, 0));
}

#[test]
fn pay_stops_at_the_committed_energy() {
    let s = setup();
    s.open_with_winners();
    s.c.settle(&ID, &s.saved(u64::MAX, 3_000));
    assert_eq!(s.token.balance(&s.ev), 16_000_000);
    assert_eq!(
        s.c.get_round(&ID).winners.get_unchecked(0).saved_wh,
        u64::MAX
    );
}

#[test]
fn payments_round_down_and_nothing_is_lost() {
    let s = setup();
    s.open();
    s.c.record_winner(&ID, &s.ev, &7, &1_000);
    s.c.settle(&ID, &vec![&s.env, (s.ev.clone(), 999)]);
    assert_eq!(s.balances(), (6, 0, DEPOSIT - 6, 0));
}

#[test]
fn only_the_verifier_can_settle() {
    let s = setup();
    s.open_with_winners();
    let saved = s.saved(8_000, 3_000);
    for signer in [&s.operator, &s.ev] {
        let r =
            s.c.mock_auths(&[MockAuth {
                address: signer,
                invoke: &MockAuthInvoke {
                    contract: &s.c.address,
                    fn_name: "settle",
                    args: (ID, saved.clone()).into_val(&s.env),
                    sub_invokes: &[],
                },
            }])
            .try_settle(&ID, &saved);
        assert!(r.is_err());
    }
    assert_eq!(s.balances(), (0, 0, 0, DEPOSIT));
}

#[test]
fn a_signature_over_other_figures_is_refused() {
    let s = setup();
    s.open_with_winners();
    let signed = s.saved(1_000, 1_000);
    let r =
        s.c.mock_auths(&[MockAuth {
            address: &s.verifier,
            invoke: &MockAuthInvoke {
                contract: &s.c.address,
                fn_name: "settle",
                args: (ID, signed).into_val(&s.env),
                sub_invokes: &[],
            },
        }])
        .try_settle(&ID, &s.saved(8_000, 3_000));
    assert!(r.is_err());
    assert_eq!(s.balances(), (0, 0, 0, DEPOSIT));
}

#[test]
fn only_the_operator_can_open_record_and_refund() {
    let s = setup();
    s.open();
    s.env.set_auths(&[]);
    assert!(s.c.try_open(&2, &s.token.address, &1, &DEADLINE).is_err());
    assert!(s.c.try_record_winner(&ID, &s.ev, &PRICE, &1_000).is_err());
    s.env.ledger().set_timestamp(DEADLINE + 1);
    assert!(s.c.try_refund(&ID).is_err());
}

#[test]
fn a_round_settles_only_once() {
    let s = setup();
    s.open_with_winners();
    s.c.settle(&ID, &s.saved(1_000, 1_000));
    assert_eq!(
        s.c.try_settle(&ID, &s.saved(8_000, 3_000)),
        Err(Ok(Error::NotOpen))
    );
    s.env.ledger().set_timestamp(DEADLINE + 1);
    assert_eq!(s.c.try_refund(&ID), Err(Ok(Error::NotOpen)));
}

#[test]
fn readings_must_match_the_winners() {
    let s = setup();
    s.open_with_winners();
    let missing = vec![&s.env, (s.ev.clone(), 1_000)];
    let swapped = vec![&s.env, (s.boiler.clone(), 1), (s.ev.clone(), 1)];
    let repeated = vec![&s.env, (s.ev.clone(), 1), (s.ev.clone(), 1)];
    for bad in [missing, swapped, repeated] {
        assert_eq!(s.c.try_settle(&ID, &bad), Err(Ok(Error::ReadingsMismatch)));
    }
    assert_eq!(s.balances(), (0, 0, 0, DEPOSIT));
}

#[test]
fn record_winner_rejects_bad_input() {
    let s = setup();
    s.open();
    let rec = |who: &Address, price: i128, wh: u64| s.c.try_record_winner(&ID, who, &price, &wh);
    assert_eq!(rec(&s.ev, 0, 1), Err(Ok(Error::InvalidAmount)));
    assert_eq!(rec(&s.ev, -1, 1), Err(Ok(Error::InvalidAmount)));
    assert_eq!(rec(&s.ev, 1, 0), Err(Ok(Error::InvalidAmount)));
    assert_eq!(rec(&s.ev, DEPOSIT, 1_001), Err(Ok(Error::Underfunded)));
    assert_eq!(rec(&s.ev, i128::MAX, 2), Err(Ok(Error::Overflow)));
    s.c.record_winner(&ID, &s.ev, &DEPOSIT, &1_000);
    assert_eq!(rec(&s.ev, 1, 1), Err(Ok(Error::DuplicateWinner)));
    assert_eq!(rec(&s.boiler, 1_000, 1), Err(Ok(Error::Underfunded)));
}

#[test]
fn winners_are_limited() {
    let s = setup();
    s.open();
    for _ in 0..MAX_WINNERS {
        s.c.record_winner(&ID, &Address::generate(&s.env), &1_000, &1);
    }
    assert_eq!(
        s.c.try_record_winner(&ID, &s.ev, &1_000, &1),
        Err(Ok(Error::TooManyWinners))
    );
}

#[test]
fn open_rejects_bad_input() {
    let s = setup();
    let t = &s.token.address;
    assert_eq!(
        s.c.try_open(&ID, t, &0, &DEADLINE),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        s.c.try_open(&ID, t, &1, &START),
        Err(Ok(Error::BadDeadline))
    );
    assert!(s.c.try_open(&ID, t, &(DEPOSIT + 1), &DEADLINE).is_err());
    // The failed transfer must not leave a round behind.
    assert_eq!(s.c.try_get_round(&ID), Err(Ok(Error::NoSuchRound)));
    s.open();
    assert_eq!(
        s.c.try_open(&ID, t, &1, &DEADLINE),
        Err(Ok(Error::RoundExists))
    );
}

#[test]
fn refund_only_after_the_deadline() {
    let s = setup();
    s.open_with_winners();
    s.env.ledger().set_timestamp(DEADLINE);
    assert_eq!(s.c.try_refund(&ID), Err(Ok(Error::DeadlineNotReached)));
    s.env.ledger().set_timestamp(DEADLINE + 1);
    assert_eq!(
        s.c.try_settle(&ID, &s.saved(8_000, 3_000)),
        Err(Ok(Error::DeadlinePassed))
    );
    s.c.refund(&ID);
    assert_eq!(s.balances(), (0, 0, DEPOSIT, 0));
    assert_eq!(s.c.get_round(&ID).state, State::Refunded);
}

#[test]
fn a_blocked_winner_does_not_block_the_others_and_can_claim_later() {
    let s = setup();
    s.open_with_winners();
    s.admin.set_authorized(&s.ev, &false);
    s.c.settle(&ID, &s.saved(8_000, 3_000));
    assert_eq!(
        s.balances(),
        (0, 6_000_000, DEPOSIT - 22_000_000, 16_000_000)
    );
    assert!(s.c.try_claim(&ID, &s.ev).is_err());
    s.admin.set_authorized(&s.ev, &true);
    assert_eq!(s.c.claim(&ID, &s.ev), 16_000_000);
    assert_eq!(s.token.balance(&s.ev), 16_000_000);
    assert_eq!(s.token.balance(&s.c.address), 0);
    assert_eq!(s.c.try_claim(&ID, &s.ev), Err(Ok(Error::NothingToClaim)));
}

#[test]
fn a_blocked_operator_can_claim_the_remainder_later() {
    let s = setup();
    s.open_with_winners();
    s.admin.set_authorized(&s.operator, &false);
    s.c.settle(&ID, &s.saved(8_000, 3_000));
    assert_eq!(s.c.get_round(&ID).unreturned, DEPOSIT - 22_000_000);
    s.admin.set_authorized(&s.operator, &true);
    s.c.claim(&ID, &s.operator);
    assert_eq!(s.balances().2, DEPOSIT - 22_000_000);
}

#[test]
#[should_panic]
fn operator_and_verifier_must_differ() {
    let env = Env::default();
    let a = Address::generate(&env);
    env.register(FlexEscrow, (a.clone(), a));
}

#[test]
fn a_home_link_is_written_once_and_only_by_the_operator() {
    let s = setup();
    assert_eq!(s.c.home_device(&s.ev), None);
    s.c.register_home(&s.ev, &symbol_short!("ev"));
    assert_eq!(
        s.c.try_register_home(&s.ev, &symbol_short!("boiler")),
        Err(Ok(Error::HomeExists))
    );
    assert_eq!(s.c.home_device(&s.ev), Some(symbol_short!("ev")));
    s.env.set_auths(&[]);
    assert!(s
        .c
        .try_register_home(&s.boiler, &symbol_short!("boiler"))
        .is_err());
    assert_eq!(s.c.home_device(&s.boiler), None);
}

#[test]
fn history_and_recent_rounds_are_read_from_storage() {
    let s = setup();
    for id in 1..=(MAX_INDEX as u64 + 2) {
        s.c.open(&id, &s.token.address, &1_000, &DEADLINE);
        s.c.record_winner(&id, &s.ev, &1_000, &1);
    }
    let history = s.c.history(&s.ev);
    assert_eq!(history.len(), MAX_INDEX);
    assert_eq!(history.first(), Some(3));
    assert_eq!(history.last(), Some(MAX_INDEX as u64 + 2));
    assert_eq!(s.c.recent_rounds(), history);
    assert_eq!(s.c.history(&s.boiler).len(), 0);
}
