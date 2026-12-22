//! FlexEscrow: pay-per-kWh escrow for demand flexibility.
//!
//! For each round the operator deposits a token (EURC or a test token) and records
//! the winners with their price per kWh and committed energy. A separate verifier
//! authorises the energy each winner saved (from a SIMULATED meter in this project),
//! and the contract pays `kWh x price` and returns the rest to the operator.
//!
//! Units: energy in watt-hours, money in the token's smallest units.
//!
//! Device links and round indexes are kept in contract storage, so they can be read
//! long after RPC nodes have dropped the events.
//!
//! What each key can do:
//! - operator: fund a round, record winners, take the deposit back after the deadline
//!   if the verifier never settled, and link a household wallet to a demo device
//!   (once: a link can never be changed).
//! - verifier: report the saved energy, once, up to the deadline. It cannot choose
//!   where money goes, and nobody is paid for more than they committed.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    Address, Env, Symbol, Vec,
};

/// Keeps one settlement within a transaction's resource limits.
pub const MAX_WINNERS: u32 = 10;
/// Round ids kept per winner and for the contract as a whole (oldest dropped first).
pub const MAX_INDEX: u32 = 30;

const DAY_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_LEDGERS;
const TTL_EXTEND: u32 = 90 * DAY_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    SameRoles = 1,
    RoundExists = 2,
    NoSuchRound = 3,
    NotOpen = 4,
    InvalidAmount = 5,
    BadDeadline = 6,
    TooManyWinners = 7,
    DuplicateWinner = 8,
    Underfunded = 9,
    CannotReceive = 10,
    ReadingsMismatch = 11,
    DeadlinePassed = 12,
    DeadlineNotReached = 13,
    NothingToClaim = 14,
    Overflow = 15,
    HomeExists = 16,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum State {
    Open,
    Settled,
    Refunded,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Winner {
    pub account: Address,
    /// Token units paid per kWh saved.
    pub price_per_kwh: i128,
    /// Most energy this winner can be paid for.
    pub committed_wh: u64,
    /// Energy the verifier reported.
    pub saved_wh: u64,
    /// Payment that could not be delivered at settlement and waits for `claim`.
    pub unpaid: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Round {
    pub token: Address,
    pub deposit: i128,
    /// Sum of every winner's maximum payment; never above `deposit`.
    pub reserved: i128,
    /// Unix seconds. Settle up to and including it; refund only after it.
    pub deadline: u64,
    pub state: State,
    pub winners: Vec<Winner>,
    /// Remainder that could not be returned to the operator at settlement.
    pub unreturned: i128,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Operator,
    Verifier,
    Round(u64),
    /// The demo device a household wallet owns. Written once.
    Home(Address),
    /// Rounds in which an account was recorded as a winner.
    History(Address),
    /// Rounds opened on this contract.
    Recent,
}

#[contractevent]
pub struct Opened {
    #[topic]
    pub round: u64,
    pub token: Address,
    pub deposit: i128,
    pub deadline: u64,
}

#[contractevent]
pub struct WinnerRecorded {
    #[topic]
    pub round: u64,
    #[topic]
    pub winner: Address,
    pub price_per_kwh: i128,
    pub committed_wh: u64,
}

#[contractevent]
pub struct Paid {
    #[topic]
    pub round: u64,
    #[topic]
    pub winner: Address,
    pub saved_wh: u64,
    pub amount: i128,
    /// False when the transfer failed and the amount waits for `claim`.
    pub delivered: bool,
}

#[contractevent]
pub struct Settled {
    #[topic]
    pub round: u64,
    pub paid: i128,
    pub returned: i128,
}

#[contractevent]
pub struct Refunded {
    #[topic]
    pub round: u64,
    pub amount: i128,
}

#[contractevent]
pub struct Claimed {
    #[topic]
    pub round: u64,
    #[topic]
    pub account: Address,
    pub amount: i128,
}

fn keep(env: &Env, key: &Key) {
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND);
}

fn index(env: &Env, key: &Key) -> Vec<u64> {
    env.storage()
        .persistent()
        .get(key)
        .unwrap_or_else(|| Vec::new(env))
}

fn append(env: &Env, key: Key, id: u64) {
    let mut ids = index(env, &key);
    if ids.len() >= MAX_INDEX {
        ids.pop_front();
    }
    ids.push_back(id);
    env.storage().persistent().set(&key, &ids);
    keep(env, &key);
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

fn load(env: &Env, id: u64) -> Result<Round, Error> {
    env.storage()
        .persistent()
        .get(&Key::Round(id))
        .ok_or(Error::NoSuchRound)
}

fn save(env: &Env, id: u64, round: &Round) {
    let key = Key::Round(id);
    env.storage().persistent().set(&key, round);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

/// Sends from the contract; false if the token refused (e.g. trustline removed or frozen).
fn try_pay(env: &Env, token: &Address, to: &Address, amount: i128) -> bool {
    matches!(
        token::TokenClient::new(env, token).try_transfer(
            &env.current_contract_address(),
            to,
            &amount
        ),
        Ok(Ok(()))
    )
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
    }

    /// Operator: create a round and move `deposit` of `token` into the contract.
    pub fn open(
        env: Env,
        id: u64,
        token: Address,
        deposit: i128,
        deadline: u64,
    ) -> Result<(), Error> {
        let operator = address(&env, Key::Operator);
        operator.require_auth();
        if env.storage().persistent().has(&Key::Round(id)) {
            return Err(Error::RoundExists);
        }
        if deposit <= 0 {
            return Err(Error::InvalidAmount);
        }
        if deadline <= env.ledger().timestamp() {
            return Err(Error::BadDeadline);
        }
        let round = Round {
            token: token.clone(),
            deposit,
            reserved: 0,
            deadline,
            state: State::Open,
            winners: Vec::new(&env),
            unreturned: 0,
        };
        save(&env, id, &round);
        append(&env, Key::Recent, id);
        token::TokenClient::new(&env, &token).transfer(
            &operator,
            env.current_contract_address(),
            &deposit,
        );
        Opened {
            round: id,
            token,
            deposit,
            deadline,
        }
        .publish(&env);
        Ok(())
    }

    /// Operator: record a winner. The deposit must cover every winner in full.
    pub fn record_winner(
        env: Env,
        id: u64,
        winner: Address,
        price_per_kwh: i128,
        committed_wh: u64,
    ) -> Result<(), Error> {
        address(&env, Key::Operator).require_auth();
        let mut round = load(&env, id)?;
        if round.state != State::Open {
            return Err(Error::NotOpen);
        }
        if env.ledger().timestamp() > round.deadline {
            return Err(Error::DeadlinePassed);
        }
        if price_per_kwh <= 0 || committed_wh == 0 {
            return Err(Error::InvalidAmount);
        }
        if round.winners.len() >= MAX_WINNERS {
            return Err(Error::TooManyWinners);
        }
        if round.winners.iter().any(|w| w.account == winner) {
            return Err(Error::DuplicateWinner);
        }
        let most = amount_for(&env, price_per_kwh, committed_wh);
        let reserved = round.reserved.checked_add(most).ok_or(Error::Overflow)?;
        if reserved > round.deposit {
            return Err(Error::Underfunded);
        }
        // A classic account without a trustline has no balance to read: catch it now, not at payout.
        if token::TokenClient::new(&env, &round.token)
            .try_balance(&winner)
            .is_err()
        {
            return Err(Error::CannotReceive);
        }
        round.reserved = reserved;
        round.winners.push_back(Winner {
            account: winner.clone(),
            price_per_kwh,
            committed_wh,
            saved_wh: 0,
            unpaid: 0,
        });
        save(&env, id, &round);
        append(&env, Key::History(winner.clone()), id);
        WinnerRecorded {
            round: id,
            winner,
            price_per_kwh,
            committed_wh,
        }
        .publish(&env);
        Ok(())
    }

    /// Verifier: report the energy each winner saved, in the order they were recorded.
    /// The verifier's authorisation covers these exact figures.
    pub fn settle(env: Env, id: u64, saved: Vec<(Address, u64)>) -> Result<(), Error> {
        address(&env, Key::Verifier).require_auth();
        let mut round = load(&env, id)?;
        if round.state != State::Open {
            return Err(Error::NotOpen);
        }
        if env.ledger().timestamp() > round.deadline {
            return Err(Error::DeadlinePassed);
        }
        if round.winners.is_empty() || saved.len() != round.winners.len() {
            return Err(Error::ReadingsMismatch);
        }
        let mut total: i128 = 0;
        let mut winners = Vec::new(&env);
        for (mut w, (account, wh)) in round.winners.iter().zip(saved.iter()) {
            if w.account != account {
                return Err(Error::ReadingsMismatch);
            }
            let amount = amount_for(&env, w.price_per_kwh, wh.min(w.committed_wh));
            total += amount;
            w.saved_wh = wh;
            let delivered = amount == 0 || try_pay(&env, &round.token, &account, amount);
            if !delivered {
                w.unpaid = amount;
            }
            Paid {
                round: id,
                winner: account,
                saved_wh: wh,
                amount,
                delivered,
            }
            .publish(&env);
            winners.push_back(w);
        }
        let rest = round.deposit - total;
        let operator = address(&env, Key::Operator);
        if rest > 0 && !try_pay(&env, &round.token, &operator, rest) {
            round.unreturned = rest;
        }
        round.winners = winners;
        round.state = State::Settled;
        save(&env, id, &round);
        Settled {
            round: id,
            paid: total,
            returned: rest,
        }
        .publish(&env);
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
        save(&env, id, &round);
        token::TokenClient::new(&env, &round.token).transfer(
            &env.current_contract_address(),
            &operator,
            &round.deposit,
        );
        Refunded {
            round: id,
            amount: round.deposit,
        }
        .publish(&env);
        Ok(())
    }

    /// Retry a payment that failed at settlement. Anyone may call it: the money can
    /// only go to the account it is owed to.
    pub fn claim(env: Env, id: u64, account: Address) -> Result<i128, Error> {
        let mut round = load(&env, id)?;
        let mut amount: i128 = 0;
        for i in 0..round.winners.len() {
            let mut w = round.winners.get_unchecked(i);
            if w.account == account && w.unpaid > 0 {
                amount += w.unpaid;
                w.unpaid = 0;
                round.winners.set(i, w);
            }
        }
        if round.unreturned > 0 && account == address(&env, Key::Operator) {
            amount += round.unreturned;
            round.unreturned = 0;
        }
        if amount == 0 {
            return Err(Error::NothingToClaim);
        }
        save(&env, id, &round);
        token::TokenClient::new(&env, &round.token).transfer(
            &env.current_contract_address(),
            &account,
            &amount,
        );
        Claimed {
            round: id,
            account,
            amount,
        }
        .publish(&env);
        Ok(amount)
    }

    /// Operator: link a household wallet to its demo device. A link is permanent, so
    /// nobody can move a household's device afterwards, the operator included.
    pub fn register_home(env: Env, home: Address, device: Symbol) -> Result<(), Error> {
        address(&env, Key::Operator).require_auth();
        let key = Key::Home(home);
        if env.storage().persistent().has(&key) {
            return Err(Error::HomeExists);
        }
        env.storage().persistent().set(&key, &device);
        keep(&env, &key);
        Ok(())
    }

    pub fn home_device(env: Env, home: Address) -> Option<Symbol> {
        env.storage().persistent().get(&Key::Home(home))
    }

    /// The latest rounds in which `account` was recorded, oldest first.
    pub fn history(env: Env, account: Address) -> Vec<u64> {
        index(&env, &Key::History(account))
    }

    /// The latest rounds opened on this contract, oldest first.
    pub fn recent_rounds(env: Env) -> Vec<u64> {
        index(&env, &Key::Recent)
    }

    pub fn get_round(env: Env, id: u64) -> Result<Round, Error> {
        load(&env, id)
    }

    pub fn roles(env: Env) -> (Address, Address) {
        (address(&env, Key::Operator), address(&env, Key::Verifier))
    }
}

#[cfg(test)]
mod test;
