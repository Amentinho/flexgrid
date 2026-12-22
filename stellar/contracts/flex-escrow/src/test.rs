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
const ID: u64 = 1; // ids are sequential from 1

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
    c.register(&ev, &symbol_short!("ev"));
    c.register(&boiler, &symbol_short!("boiler"));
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
    fn offer(&self, account: &Address, price: i128, wh: u64) -> Offer {
        Offer {
            account: account.clone(),
            price_per_kwh: price,
            committed_wh: wh,
        }
    }

    fn try_open(&self, deposit: i128, offers: Vec<Offer>) -> Option<Error> {
        self.c
            .try_open(&self.token.address, &deposit, &DEADLINE, &false, &offers)
            .err()
            .map(|e| e.unwrap())
    }

    /// EV commits 8 kWh, water heater 3 kWh.
    fn open(&self) -> u64 {
        let offers = vec![
            &self.env,
            self.offer(&self.ev, PRICE, 8_000),
            self.offer(&self.boiler, PRICE, 3_000),
        ];
        self.c
            .open(&self.token.address, &DEPOSIT, &DEADLINE, &false, &offers)
    }

    /// One winner and a small deposit.
    fn open_small(&self) -> u64 {
        let offers = vec![&self.env, self.offer(&self.ev, 1_000, 1_000)];
        self.c
            .open(&self.token.address, &1_000, &DEADLINE, &false, &offers)
    }

    fn saved(&self, ev_wh: u64, boiler_wh: u64) -> Vec<u64> {
        vec![&self.env, ev_wh, boiler_wh]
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
    assert_eq!(s.open(), ID);
    assert_eq!(s.balances(), (0, 0, 0, DEPOSIT));
    assert_eq!(s.c.roles(), (s.operator.clone(), s.verifier.clone()));
    let r = s.c.get_round(&ID);
    assert_eq!((r.count, r.winners.len()), (2, MAX_WINNERS));
}

#[test]
fn settle_pays_kwh_times_price_and_returns_the_rest() {
    let s = setup();
    s.open();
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
    s.open();
    s.c.settle(&ID, &s.saved(4_000, 0));
    assert_eq!(s.balances(), (8_000_000, 0, DEPOSIT - 8_000_000, 0));
}

#[test]
fn pay_stops_at_the_committed_energy() {
    let s = setup();
    s.open();
    s.c.settle(&ID, &s.saved(u64::MAX, 3_000));
    assert_eq!(s.token.balance(&s.ev), 16_000_000);
}

#[test]
fn payments_round_down_and_nothing_is_lost() {
    let s = setup();
    let offers = vec![&s.env, s.offer(&s.ev, 7, 1_000)];
    s.c.open(&s.token.address, &DEPOSIT, &DEADLINE, &false, &offers);
    s.c.settle(&ID, &vec![&s.env, 999]);
    assert_eq!(s.balances(), (6, 0, DEPOSIT - 6, 0));
}

#[test]
fn only_the_verifier_can_settle() {
    let s = setup();
    s.open();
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
fn only_the_operator_can_register_open_and_refund() {
    let s = setup();
    s.open();
    s.env.set_auths(&[]);
    let other = Address::generate(&s.env);
    assert!(s.c.try_register(&other, &symbol_short!("ev")).is_err());
    let offers = vec![&s.env, s.offer(&s.ev, 1, 1_000)];
    assert!(s
        .c
        .try_open(&s.token.address, &1, &DEADLINE, &false, &offers)
        .is_err());
    s.env.ledger().set_timestamp(DEADLINE + 1);
    assert!(s.c.try_refund(&ID).is_err());
    assert_eq!(s.c.account(&other), None);
}

#[test]
fn an_account_is_registered_once() {
    let s = setup();
    assert_eq!(
        s.c.try_register(&s.ev, &symbol_short!("boiler")),
        Err(Ok(Error::AlreadyRegistered))
    );
    assert_eq!(s.c.account(&s.ev).unwrap().device, symbol_short!("ev"));
}

#[test]
fn a_round_settles_only_once() {
    let s = setup();
    s.open();
    s.c.settle(&ID, &s.saved(1_000, 1_000));
    assert_eq!(
        s.c.try_settle(&ID, &s.saved(8_000, 3_000)),
        Err(Ok(Error::NotOpen))
    );
    s.env.ledger().set_timestamp(DEADLINE + 1);
    assert_eq!(s.c.try_refund(&ID), Err(Ok(Error::NotOpen)));
}

#[test]
fn readings_must_match_the_winner_count() {
    let s = setup();
    s.open();
    for bad in [vec![&s.env, 1], vec![&s.env, 1, 1, 1]] {
        assert_eq!(s.c.try_settle(&ID, &bad), Err(Ok(Error::ReadingsMismatch)));
    }
    assert_eq!(s.balances(), (0, 0, 0, DEPOSIT));
}

#[test]
fn open_rejects_bad_input() {
    let s = setup();
    let one = |who: &Address, price: i128, wh: u64| vec![&s.env, s.offer(who, price, wh)];
    let ok = one(&s.ev, 1, 1_000);
    assert_eq!(s.try_open(0, ok.clone()), Some(Error::InvalidAmount));
    assert_eq!(
        s.try_open(DEPOSIT, one(&s.ev, 0, 1)),
        Some(Error::InvalidAmount)
    );
    assert_eq!(
        s.try_open(DEPOSIT, one(&s.ev, 1, 0)),
        Some(Error::InvalidAmount)
    );
    assert_eq!(
        s.try_open(DEPOSIT, one(&s.ev, DEPOSIT, 1_001)),
        Some(Error::Underfunded)
    );
    assert_eq!(
        s.try_open(DEPOSIT, one(&s.ev, i128::MAX, 2)),
        Some(Error::Overflow)
    );
    assert_eq!(s.try_open(DEPOSIT, vec![&s.env]), Some(Error::WinnerCount));
    let twice = vec![&s.env, s.offer(&s.ev, 1, 1), s.offer(&s.ev, 1, 1)];
    assert_eq!(s.try_open(DEPOSIT, twice), Some(Error::DuplicateWinner));
    let five = vec![
        &s.env,
        s.offer(&s.ev, 1, 1),
        s.offer(&s.ev, 1, 1),
        s.offer(&s.ev, 1, 1),
        s.offer(&s.ev, 1, 1),
        s.offer(&s.ev, 1, 1),
    ];
    assert_eq!(s.try_open(DEPOSIT, five), Some(Error::WinnerCount));
    let stranger = Address::generate(&s.env);
    assert_eq!(
        s.try_open(DEPOSIT, one(&stranger, 1, 1_000)),
        Some(Error::NotRegistered)
    );
    assert!(s
        .c
        .try_open(&s.token.address, &1, &START, &false, &ok)
        .is_err());
    assert!(s
        .c
        .try_open(&s.token.address, &(DEPOSIT + 1), &DEADLINE, &false, &ok)
        .is_err());
    // The failed transfer must not leave a round behind.
    assert_eq!(s.c.try_get_round(&ID), Err(Ok(Error::NoSuchRound)));
    assert_eq!(s.c.stats().next, 1);
}

#[test]
fn refund_only_after_the_deadline() {
    let s = setup();
    s.open();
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
    s.open();
    s.admin.set_authorized(&s.ev, &false);
    s.c.settle(&ID, &s.saved(8_000, 3_000));
    assert_eq!(
        s.balances(),
        (0, 6_000_000, DEPOSIT - 22_000_000, 16_000_000)
    );
    let t = &s.token.address;
    assert_eq!(s.c.owed(&s.ev, t), 16_000_000);
    assert!(!s.c.get_round(&ID).winners.get_unchecked(0).delivered);
    assert_eq!(s.c.account(&s.ev).unwrap().earned, 0);
    assert!(s.c.try_claim(&s.ev, t).is_err());
    s.admin.set_authorized(&s.ev, &true);
    assert_eq!(s.c.claim(&s.ev, t), 16_000_000);
    assert_eq!(s.token.balance(&s.c.address), 0);
    assert_eq!(s.c.try_claim(&s.ev, t), Err(Ok(Error::NothingToClaim)));
}

#[test]
fn a_blocked_operator_can_claim_the_remainder_later() {
    let s = setup();
    s.open();
    s.admin.set_authorized(&s.operator, &false);
    s.c.settle(&ID, &s.saved(8_000, 3_000));
    s.admin.set_authorized(&s.operator, &true);
    s.c.claim(&s.operator, &s.token.address);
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
fn an_account_keeps_its_last_payouts() {
    let s = setup();
    for _ in 0..5 {
        let id = s.open_small();
        s.c.settle(&id, &vec![&s.env, 1_000]);
    }
    let a = s.c.account(&s.ev).unwrap();
    assert_eq!((a.payouts, a.earned), (5, 5_000));
    let mut rounds: std::vec::Vec<u64> = a.receipts.iter().map(|r| r.round).collect();
    rounds.sort();
    assert_eq!(rounds, [3, 4, 5]);
}

#[test]
fn old_rounds_give_up_their_slot() {
    let s = setup();
    for _ in 0..SLOTS + 2 {
        let id = s.open_small();
        s.c.settle(&id, &vec![&s.env, 1_000]);
    }
    assert_eq!(s.c.try_get_round(&2), Err(Ok(Error::NoSuchRound)));
    assert_eq!(s.c.get_round(&3).id, 3);
    let all = s.c.rounds();
    assert_eq!(all.len(), SLOTS as u32);
    assert_eq!(all.first().unwrap().id, SLOTS + 2);
    assert_eq!(all.last().unwrap().id, 3);
}

#[test]
fn a_slot_still_holding_a_deposit_is_not_overwritten_until_it_expires() {
    let s = setup();
    for _ in 0..SLOTS {
        s.open_small();
    }
    let offers = vec![&s.env, s.offer(&s.ev, 1_000, 1_000)];
    assert_eq!(s.try_open(1_000, offers.clone()), Some(Error::SlotBusy));
    let before = s.token.balance(&s.operator);
    s.env.ledger().set_timestamp(DEADLINE + 1);
    s.c.open(&s.token.address, &1_000, &(DEADLINE + 100), &false, &offers);
    // Round 1's deposit came back as the new one went in.
    assert_eq!(s.token.balance(&s.operator), before);
}

#[test]
fn stats_count_rounds_per_day() {
    let s = setup();
    s.open_small();
    s.open_small();
    assert_eq!(s.c.stats().today, 2);
    s.env.ledger().set_timestamp(100_000);
    let offers = vec![&s.env, s.offer(&s.ev, 1_000, 1_000)];
    s.c.open(&s.token.address, &1_000, &200_000, &true, &offers);
    let st = s.c.stats();
    assert_eq!((st.today, st.next, st.last_opened_at), (1, 4, 100_000));
    assert!(s.c.get_round(&3).replay);
}
