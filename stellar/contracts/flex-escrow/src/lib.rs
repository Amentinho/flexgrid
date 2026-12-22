//! FlexEscrow: pay-per-kWh escrow for demand flexibility.
//!
//! For each round the operator deposits a token (EURC or a test token) and names the
//! winners with their price per kWh and committed energy. Each winner's meter signs
//! what the device would normally have used and what it did use. A separate verifier
//! submits those readings; the contract checks every signature, pays `kWh x price` for
//! the difference and returns the rest to the operator.
//!
//! The meters in this project are SIMULATED, and the demo server holds their keys. The
//! signature shows which registered key signed a reading, not that the reading is true.
//!
//! Units: energy in watt-hours, money in the token's smallest units.
//!
//! Storage is laid out for rent, which is nearly the whole cost of a transaction:
//! - rounds live in `SLOTS` entries that are reused, so old rounds are overwritten;
//! - each account has one entry with its device and its last `RECEIPTS` payouts;
//! - both are padded to their full size when first written, so later writes never grow them.
//!
//! What each key can do:
//! - operator: register an account's device and meter key (once, never changed), open
//!   a round, and take the deposit back after the deadline if nobody settled.
//! - verifier: submit the signed readings, once, up to the deadline. It cannot change a
//!   reading or choose where money goes, and nobody is paid for more than they committed.
//! - meter: sign a reading, which is valid for one contract, round, account and device.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    symbol_short, token, xdr::ToXdr, Address, Bytes, BytesN, Env, Symbol, Vec,
};

/// Rounds kept. Round `id` is stored in slot `id % SLOTS`.
pub const SLOTS: u64 = 12;
/// Winners per round.
pub const MAX_WINNERS: u32 = 4;
/// Payouts kept per account.
pub const RECEIPTS: u32 = 3;

const DAY_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 20 * DAY_LEDGERS;
const TTL_EXTEND: u32 = 30 * DAY_LEDGERS;
const SECONDS_PER_DAY: u64 = 86_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    SameRoles = 1,
    AlreadyRegistered = 2,
    NotRegistered = 3,
    NoSuchRound = 4,
    NotOpen = 5,
    InvalidAmount = 6,
    BadDeadline = 7,
    WinnerCount = 8,
    DuplicateWinner = 9,
    Underfunded = 10,
    CannotReceive = 11,
    ReadingsMismatch = 12,
    DeadlinePassed = 13,
    DeadlineNotReached = 14,
    NothingToClaim = 15,
    Overflow = 16,
    SlotBusy = 17,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum State {
    Open = 0,
    Settled = 1,
    Refunded = 2,
}

/// What a winner's meter reported for the round's window.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reading {
    /// Energy the device would have used without the event.
    pub normal_wh: u64,
    /// Energy it did use.
    pub used_wh: u64,
    /// The meter's ed25519 signature over `reading_message`.
    pub signature: BytesN<64>,
}

/// A winning bid, as given to `open`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Offer {
    pub account: Address,
    /// Token units paid per kWh saved.
    pub price_per_kwh: i128,
    /// Most energy this winner can be paid for.
    pub committed_wh: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Winner {
    pub account: Address,
    pub price_per_kwh: i128,
    pub committed_wh: u64,
    /// Energy the verifier reported.
    pub saved_wh: u64,
    pub paid: i128,
    /// False when the transfer failed and the amount is owed (see `claim`).
    pub delivered: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Round {
    pub id: u64,
    pub token: Address,
    pub deposit: i128,
    pub opened_at: u64,
    /// Unix seconds. Settle up to and including it; refund only after it.
    pub deadline: u64,
    pub state: State,
    /// Run on recorded grid data rather than the live feed.
    pub replay: bool,
    /// How many of `winners` are real; the rest is padding.
    pub count: u32,
    pub winners: Vec<Winner>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    /// 0 for an empty entry.
    pub round: u64,
    pub normal_wh: u64,
    pub used_wh: u64,
    /// The meter signature that was checked before paying.
    pub signature: BytesN<64>,
    pub saved_wh: u64,
    pub committed_wh: u64,
    pub price_per_kwh: i128,
    pub paid: i128,
    pub delivered: bool,
    pub replay: bool,
    pub at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Account {
    pub device: Symbol,
    /// Public key of the device's meter.
    pub meter: BytesN<32>,
    /// Payouts ever recorded; receipt `n` is at `n % RECEIPTS`.
    pub payouts: u32,
    /// Total delivered to this account, in the units of the tokens used.
    pub earned: i128,
    pub receipts: Vec<Receipt>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Stats {
    /// Id the next round will get. Ids start at 1.
    pub next: u64,
    /// Unix day of the last round, and how many rounds that day had.
    pub day: u64,
    pub today: u32,
    pub last_opened_at: u64,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Operator,
    Verifier,
    Stats,
    Slot(u64),
    Account(Address),
    /// (account, token): a payment that could not be delivered.
    Owed(Address, Address),
}

#[contractevent]
pub struct Opened {
    #[topic]
    pub round: u64,
    pub deposit: i128,
}

#[contractevent]
pub struct Paid {
    #[topic]
    pub round: u64,
    #[topic]
    pub winner: Address,
    pub saved_wh: u64,
    pub amount: i128,
    pub delivered: bool,
}

#[contractevent]
pub struct Refunded {
    #[topic]
    pub round: u64,
    pub amount: i128,
}

fn keep(env: &Env, key: &Key) {
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND);
}

fn put<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, value: &V) {
    env.storage().persistent().set(key, value);
    keep(env, key);
}

/// `price_per_kwh * wh / 1000`, rounded down.
fn amount_for(env: &Env, price_per_kwh: i128, wh: u64) -> i128 {
    match price_per_kwh.checked_mul(wh as i128) {
        Some(x) => x / 1000,
        None => panic_with_error!(env, Error::Overflow),
    }
}

fn address(env: &Env, key: Key) -> Address {
    // Both roles are written by the constructor.
    env.storage().instance().get(&key).unwrap()
}

fn stats(env: &Env) -> Stats {
    env.storage().instance().get(&Key::Stats).unwrap()
}

/// The bytes a meter signs: the XDR of
/// `("reading", network id, contract, round, account, device, normal_wh, used_wh)`.
fn message(
    env: &Env,
    id: u64,
    account: &Address,
    device: &Symbol,
    normal_wh: u64,
    used_wh: u64,
) -> Bytes {
    (
        symbol_short!("reading"),
        env.ledger().network_id(),
        env.current_contract_address(),
        id,
        account.clone(),
        device.clone(),
        normal_wh,
        used_wh,
    )
        .to_xdr(env)
}

fn load(env: &Env, id: u64) -> Result<Round, Error> {
    let round: Option<Round> = env.storage().persistent().get(&Key::Slot(id % SLOTS));
    round.filter(|r| r.id == id).ok_or(Error::NoSuchRound)
}

fn save(env: &Env, round: &Round) {
    put(env, &Key::Slot(round.id % SLOTS), round);
}

/// Sends from the contract. If the token refuses (e.g. trustline removed or frozen) the
/// amount is recorded as owed instead, and false is returned.
fn pay(env: &Env, token: &Address, to: &Address, amount: i128) -> bool {
    if amount == 0 {
        return true;
    }
    let sent = token::TokenClient::new(env, token).try_transfer(
        &env.current_contract_address(),
        to,
        &amount,
    );
    if matches!(sent, Ok(Ok(()))) {
        return true;
    }
    let key = Key::Owed(to.clone(), token.clone());
    let owed: i128 = env.storage().persistent().get(&key).unwrap_or(0);
    put(env, &key, &(owed + amount));
    false
}

#[contract]
pub struct FlexEscrow;

#[contractimpl]
impl FlexEscrow {
    pub fn __constructor(env: Env, operator: Address, verifier: Address) {
        if operator == verifier {
            panic_with_error!(&env, Error::SameRoles);
        }
        env.storage().instance().set(&Key::Operator, &operator);
        env.storage().instance().set(&Key::Verifier, &verifier);
        env.storage().instance().set(
            &Key::Stats,
            &Stats {
                next: 1,
                day: 0,
                today: 0,
                last_opened_at: 0,
            },
        );
    }

    /// Operator: give an account its demo device and that device's meter key. Permanent,
    /// so nobody can move a household's device or swap its meter afterwards.
    pub fn register(
        env: Env,
        account: Address,
        device: Symbol,
        meter: BytesN<32>,
    ) -> Result<(), Error> {
        address(&env, Key::Operator).require_auth();
        let key = Key::Account(account);
        if env.storage().persistent().has(&key) {
            return Err(Error::AlreadyRegistered);
        }
        let empty = Receipt {
            round: 0,
            normal_wh: 0,
            used_wh: 0,
            signature: BytesN::from_array(&env, &[0; 64]),
            saved_wh: 0,
            committed_wh: 0,
            price_per_kwh: 0,
            paid: 0,
            delivered: false,
            replay: false,
            at: 0,
        };
        let mut receipts = Vec::new(&env);
        for _ in 0..RECEIPTS {
            receipts.push_back(empty.clone());
        }
        put(
            &env,
            &key,
            &Account {
                device,
                meter,
                payouts: 0,
                earned: 0,
                receipts,
            },
        );
        Ok(())
    }

    /// Operator: open a round with its winners and move `deposit` of `token` into the
    /// contract. The deposit must cover every winner in full. Returns the round id.
    pub fn open(
        env: Env,
        token: Address,
        deposit: i128,
        deadline: u64,
        replay: bool,
        offers: Vec<Offer>,
    ) -> Result<u64, Error> {
        let operator = address(&env, Key::Operator);
        operator.require_auth();
        let now = env.ledger().timestamp();
        if deposit <= 0 {
            return Err(Error::InvalidAmount);
        }
        if deadline <= now {
            return Err(Error::BadDeadline);
        }
        let count = offers.len();
        if count == 0 || count > MAX_WINNERS {
            return Err(Error::WinnerCount);
        }
        let client = token::TokenClient::new(&env, &token);
        let mut winners: Vec<Winner> = Vec::new(&env);
        let mut reserved: i128 = 0;
        for o in offers.iter() {
            if o.price_per_kwh <= 0 || o.committed_wh == 0 {
                return Err(Error::InvalidAmount);
            }
            if winners.iter().any(|w| w.account == o.account) {
                return Err(Error::DuplicateWinner);
            }
            if !env
                .storage()
                .persistent()
                .has(&Key::Account(o.account.clone()))
            {
                return Err(Error::NotRegistered);
            }
            reserved = reserved
                .checked_add(amount_for(&env, o.price_per_kwh, o.committed_wh))
                .ok_or(Error::Overflow)?;
            // A classic account without a trustline has no balance to read: catch it now, not at payout.
            if client.try_balance(&o.account).is_err() {
                return Err(Error::CannotReceive);
            }
            winners.push_back(Winner {
                account: o.account,
                price_per_kwh: o.price_per_kwh,
                committed_wh: o.committed_wh,
                saved_wh: 0,
                paid: 0,
                delivered: false,
            });
        }
        if reserved > deposit {
            return Err(Error::Underfunded);
        }
        while winners.len() < MAX_WINNERS {
            winners.push_back(Winner {
                account: env.current_contract_address(),
                price_per_kwh: 0,
                committed_wh: 0,
                saved_wh: 0,
                paid: 0,
                delivered: false,
            });
        }

        let mut s = stats(&env);
        let id = s.next;
        // The slot's previous round must not hold money any more.
        let previous: Option<Round> = env.storage().persistent().get(&Key::Slot(id % SLOTS));
        if let Some(old) = previous.filter(|r| r.state == State::Open) {
            if now <= old.deadline {
                return Err(Error::SlotBusy);
            }
            pay(&env, &old.token, &operator, old.deposit);
            Refunded {
                round: old.id,
                amount: old.deposit,
            }
            .publish(&env);
        }

        let day = now / SECONDS_PER_DAY;
        s.today = if s.day == day { s.today + 1 } else { 1 };
        s.day = day;
        s.next = id + 1;
        s.last_opened_at = now;
        env.storage().instance().set(&Key::Stats, &s);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);

        save(
            &env,
            &Round {
                id,
                token,
                deposit,
                opened_at: now,
                deadline,
                state: State::Open,
                replay,
                count,
                winners,
            },
        );
        client.transfer(&operator, env.current_contract_address(), &deposit);
        Opened { round: id, deposit }.publish(&env);
        Ok(id)
    }

    /// Verifier: submit one signed reading per winner, in the round's winner order. A
    /// signature that does not match its winner's meter key aborts the whole call.
    pub fn settle(env: Env, id: u64, readings: Vec<Reading>) -> Result<(), Error> {
        address(&env, Key::Verifier).require_auth();
        let mut round = load(&env, id)?;
        if round.state != State::Open {
            return Err(Error::NotOpen);
        }
        let now = env.ledger().timestamp();
        if now > round.deadline {
            return Err(Error::DeadlinePassed);
        }
        if readings.len() != round.count {
            return Err(Error::ReadingsMismatch);
        }
        let mut total: i128 = 0;
        for (i, r) in readings.iter().enumerate() {
            let i = i as u32;
            let mut w = round.winners.get_unchecked(i);
            let key = Key::Account(w.account.clone());
            let mut a: Account = env.storage().persistent().get(&key).unwrap();
            let msg = message(&env, id, &w.account, &a.device, r.normal_wh, r.used_wh);
            env.crypto().ed25519_verify(&a.meter, &msg, &r.signature);
            let wh = r.normal_wh.saturating_sub(r.used_wh);
            let amount = amount_for(&env, w.price_per_kwh, wh.min(w.committed_wh));
            total += amount;
            w.saved_wh = wh;
            w.paid = amount;
            w.delivered = pay(&env, &round.token, &w.account, amount);

            a.receipts.set(
                a.payouts % RECEIPTS,
                Receipt {
                    round: id,
                    normal_wh: r.normal_wh,
                    used_wh: r.used_wh,
                    signature: r.signature,
                    saved_wh: wh,
                    committed_wh: w.committed_wh,
                    price_per_kwh: w.price_per_kwh,
                    paid: amount,
                    delivered: w.delivered,
                    replay: round.replay,
                    at: now,
                },
            );
            a.payouts += 1;
            if w.delivered {
                a.earned += amount;
            }
            put(&env, &key, &a);

            Paid {
                round: id,
                winner: w.account.clone(),
                saved_wh: wh,
                amount,
                delivered: w.delivered,
            }
            .publish(&env);
            round.winners.set(i, w);
        }
        pay(
            &env,
            &round.token,
            &address(&env, Key::Operator),
            round.deposit - total,
        );
        round.state = State::Settled;
        save(&env, &round);
        Ok(())
    }

    /// Operator: take the whole deposit back if the deadline passed without a settlement.
    pub fn refund(env: Env, id: u64) -> Result<(), Error> {
        let operator = address(&env, Key::Operator);
        operator.require_auth();
        let mut round = load(&env, id)?;
        if round.state != State::Open {
            return Err(Error::NotOpen);
        }
        if env.ledger().timestamp() <= round.deadline {
            return Err(Error::DeadlineNotReached);
        }
        round.state = State::Refunded;
        save(&env, &round);
        pay(&env, &round.token, &operator, round.deposit);
        Refunded {
            round: id,
            amount: round.deposit,
        }
        .publish(&env);
        Ok(())
    }

    /// Retry a payment that failed. Anyone may call it: the money can only go to the
    /// account it is owed to.
    pub fn claim(env: Env, account: Address, token: Address) -> Result<i128, Error> {
        let key = Key::Owed(account.clone(), token.clone());
        let amount: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        if amount == 0 {
            return Err(Error::NothingToClaim);
        }
        env.storage().persistent().remove(&key);
        token::TokenClient::new(&env, &token).transfer(
            &env.current_contract_address(),
            &account,
            &amount,
        );
        Ok(amount)
    }

    /// The bytes a registered account's meter has to sign for round `id`.
    pub fn reading_message(
        env: Env,
        id: u64,
        account: Address,
        normal_wh: u64,
        used_wh: u64,
    ) -> Result<Bytes, Error> {
        let a: Account = env
            .storage()
            .persistent()
            .get(&Key::Account(account.clone()))
            .ok_or(Error::NotRegistered)?;
        Ok(message(&env, id, &account, &a.device, normal_wh, used_wh))
    }

    pub fn owed(env: Env, account: Address, token: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&Key::Owed(account, token))
            .unwrap_or(0)
    }

    pub fn account(env: Env, account: Address) -> Option<Account> {
        env.storage().persistent().get(&Key::Account(account))
    }

    pub fn get_round(env: Env, id: u64) -> Result<Round, Error> {
        load(&env, id)
    }

    /// Every round still stored, newest first.
    pub fn rounds(env: Env) -> Vec<Round> {
        let next = stats(&env).next;
        let mut out = Vec::new(&env);
        let mut id = next - 1;
        while id > 0 && id + SLOTS >= next {
            if let Ok(r) = load(&env, id) {
                out.push_back(r);
            }
            id -= 1;
        }
        out
    }

    pub fn stats(env: Env) -> Stats {
        stats(&env)
    }

    pub fn roles(env: Env) -> (Address, Address) {
        (address(&env, Key::Operator), address(&env, Key::Verifier))
    }
}

#[cfg(test)]
mod test;
