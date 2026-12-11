#![allow(clippy::expect_used)]

use std::io::Cursor;

use proof_trading_sdk::query::{
    decode_financial_state, validate_financial_state, AccountLedger, FeeOverrideSeq,
    FinancialState, InsurancePool, LedgerPosition, MarketLedger, FINANCIAL_STATE_FORMAT,
};
use proof_wire::query_v2::{self, Address, FeeOverride, FeeTier, RollingVolume, Side};
use proof_wire::types::FundingRate;
use rmpv::{decode::read_value, encode::write_value, Value};

const FIXTURE: &str = include_str!("../../../conformance/financial-state-v2.hex");

fn fixture() -> Vec<u8> {
    hex::decode(FIXTURE.trim()).expect("financial state v2 fixture must be valid hex")
}

/// The read the fixture pins: one account with a stored seq, one without.
fn expected() -> FinancialState {
    FinancialState {
        format: FINANCIAL_STATE_FORMAT,
        finalized_height: 42,
        finalized_time_ms: 1_765_000_000_000,
        accounts: vec![
            AccountLedger {
                owner: Address([0xab; 20]),
                balance: Some(1_000_000),
                fees_accrued: Some(-25),
                fee_override: Some(FeeOverride {
                    taker_fee_bps: Some(5),
                    maker_fee_bps: None,
                }),
                rolling_volume: Some(RollingVolume {
                    last_update_ms: 1_764_999_000_000,
                    volume_micro_usdc: 9_000_000,
                }),
                positions: vec![LedgerPosition {
                    market: 1,
                    side: Side::Buy,
                    size: 3,
                    entry_price: 66_750_000_000,
                    entry_cost: 200_250_000_000,
                    pending_funding: -12,
                }],
                fee_override_seq: Some(FeeOverrideSeq(1_765_000_000_001)),
            },
            AccountLedger {
                owner: Address([0xcd; 20]),
                balance: None,
                fees_accrued: None,
                fee_override: None,
                rolling_volume: None,
                positions: Vec::new(),
                fee_override_seq: None,
            },
        ],
        markets: vec![MarketLedger {
            market: 1,
            pool_id: 0,
            sz_decimals: 3,
            maker_fee_bps: 2,
            taker_fee_bps: 5,
            fee_tiers: vec![FeeTier {
                min_30d_volume_micro_usdc: 1_000_000_000,
                maker_fee_tenth_bps: -5,
                taker_fee_tenth_bps: 40,
            }],
            funding_interval_ms: Some(3_600_000),
            max_funding_rate_bps: 100,
            cumulative_funding: Some(-7),
            funding_rate_bps: Some(1),
            last_funding_time_ms: Some(1_764_999_600_000),
            mark_price_ewma: Some(66_800_000_000),
            funding_rate: Some(FundingRate(12_345)),
        }],
        fee_pool_balance: Some(25),
        insurance_pools: vec![InsurancePool {
            pool_id: 0,
            balance: Some(-2),
        }],
    }
}

fn value() -> Value {
    read_value(&mut Cursor::new(fixture())).expect("fixture must be a MessagePack map")
}

fn encode(value: &Value) -> Vec<u8> {
    let mut bytes = Vec::new();
    write_value(&mut bytes, value).expect("test map must encode");
    bytes
}

fn field<'a>(map: &'a mut Value, key: &str) -> &'a mut Value {
    match map {
        Value::Map(entries) => entries
            .iter_mut()
            .find(|(k, _)| k.as_str() == Some(key))
            .map(|(_, v)| v),
        _ => None,
    }
    .expect("map carries the field")
}

fn accounts(root: &mut Value) -> &mut Vec<Value> {
    match field(root, "accounts") {
        Value::Array(items) => Some(items),
        _ => None,
    }
    .expect("accounts is a list")
}

fn remove_seq(account: &mut Value) {
    if let Value::Map(entries) = account {
        entries.retain(|(k, _)| k.as_str() != Some("fee_override_seq"));
    }
}

#[test]
fn fixture_is_the_wire_encoding_of_the_expected_read() {
    assert_eq!(
        query_v2::encode(&expected()).expect("view encodes"),
        fixture(),
        "conformance/financial-state-v2.hex is proof-wire's named encoding"
    );
}

#[test]
fn a_stored_seq_and_a_reported_nil_decode_apart() {
    let (state, reported) = decode_financial_state(&fixture()).expect("fixture decodes");
    assert!(reported);
    assert_eq!(state, expected());
    assert_eq!(
        state.accounts[0].fee_override_seq,
        Some(FeeOverrideSeq(1_765_000_000_001))
    );
    assert_eq!(state.accounts[1].fee_override_seq, None);
}

#[test]
fn the_full_u64_seq_survives() {
    let mut raw = value();
    *field(&mut accounts(&mut raw)[0], "fee_override_seq") = Value::from(u64::MAX);
    let (state, _) = decode_financial_state(&encode(&raw)).expect("decodes");
    assert_eq!(
        state.accounts[0].fee_override_seq,
        Some(FeeOverrideSeq(u64::MAX))
    );
}

#[test]
fn an_older_node_without_the_field_is_reported_as_such() {
    let mut raw = value();
    accounts(&mut raw).iter_mut().for_each(remove_seq);
    let (state, reported) = decode_financial_state(&encode(&raw)).expect("older read decodes");
    assert!(!reported);
    assert!(state.accounts.iter().all(|a| a.fee_override_seq.is_none()));
    assert_eq!(state.accounts[0].balance, Some(1_000_000));
}

#[test]
fn a_mixed_report_is_refused() {
    let mut raw = value();
    remove_seq(&mut accounts(&mut raw)[1]);
    let error = decode_financial_state(&encode(&raw)).expect_err("mixed accounts are refused");
    assert!(error.contains("only some accounts"), "{error}");
}

#[test]
fn a_positional_v1_snapshot_is_refused() {
    let v1 = rmp_serde::to_vec(&(3u8, 42u64, 1u64, Vec::<u8>::new())).expect("encodes");
    assert!(decode_financial_state(&v1).is_err());
    let mut raw = value();
    accounts(&mut raw)[1] = Value::Array(Vec::new());
    assert!(decode_financial_state(&encode(&raw)).is_err());
}

#[test]
fn malformed_seq_values_are_refused() {
    for bad in [Value::from(-1), Value::from("1"), Value::F64(1.0)] {
        let mut raw = value();
        *field(&mut accounts(&mut raw)[0], "fee_override_seq") = bad;
        assert!(decode_financial_state(&encode(&raw)).is_err());
    }
}

#[test]
fn shape_validation_rejects_each_broken_invariant() {
    assert_eq!(validate_financial_state(&expected()), Ok(()));
    for mutation in 0..9 {
        let mut state = expected();
        match mutation {
            0 => state.format = query_v2::FinancialFormat(1),
            1 => state.finalized_time_ms = 0,
            2 => state.accounts.reverse(),
            3 => state.accounts.clear(),
            4 => {
                state.accounts = (1..=9u8)
                    .map(|byte| AccountLedger {
                        owner: Address([byte; 20]),
                        ..state.accounts[1].clone()
                    })
                    .collect()
            }
            5 => state.markets.clear(),
            6 => state.markets[0].fee_tiers = vec![state.markets[0].fee_tiers[0]; 17],
            7 => state.insurance_pools.clear(),
            _ => {
                let position = state.accounts[0].positions[0];
                state.accounts[0].positions = (1..=2049u32)
                    .map(|market| LedgerPosition { market, ..position })
                    .collect()
            }
        }
        assert!(
            validate_financial_state(&state).is_err(),
            "mutation {mutation}"
        );
    }
}

#[test]
fn a_repeated_or_unordered_position_is_refused() {
    let base = expected();
    let position = base.accounts[0].positions[0];
    let second = LedgerPosition {
        market: 2,
        ..position
    };
    for positions in [vec![position, position], vec![second, position]] {
        let mut state = base.clone();
        state.accounts[0].positions = positions;
        assert_eq!(
            validate_financial_state(&state),
            Err("financial state v2 position order")
        );
        let bytes = query_v2::encode(&state).expect("view encodes");
        let error = decode_financial_state(&bytes).expect_err("decode refuses it");
        assert!(error.contains("position order"), "{error}");
    }
    let mut state = base;
    state.accounts[0].positions = vec![position, second];
    assert_eq!(validate_financial_state(&state), Ok(()));
}
