#![allow(clippy::expect_used)]

use std::io::Cursor;

use proof_trading_sdk::query::{decode_account_view, decode_account_view_with_orders, AccountView};
use proof_wire::query_v2::SettlementReferenceUnavailable as Reason;
use rmpv::{decode::read_value, encode::write_value, Value};

fn fixture() -> Vec<u8> {
    hex::decode(include_str!("../../../conformance/account-v2.hex").trim())
        .expect("engine account v2 fixture must be valid hex")
}

fn value() -> Value {
    read_value(&mut Cursor::new(fixture())).expect("engine fixture must be a MessagePack map")
}

fn decode(value: &Value) -> Result<AccountView, String> {
    let mut bytes = Vec::new();
    write_value(&mut bytes, value).expect("test map must encode");
    decode_account_view(&bytes)
}

fn map_mut(value: &mut Value) -> &mut Vec<(Value, Value)> {
    match value {
        Value::Map(entries) => Some(entries),
        _ => None,
    }
    .expect("expected MessagePack map")
}

fn set_field(map: &mut Value, key: &str, val: Value) {
    let entries = map_mut(map);
    if let Some((_, existing)) = entries.iter_mut().find(|(k, _)| k.as_str() == Some(key)) {
        *existing = val;
    } else {
        entries.push((Value::from(key), val));
    }
}

fn remove_field(map: &mut Value, key: &str) {
    map_mut(map).retain(|(k, _)| k.as_str() != Some(key));
}

fn first_position_mut(root: &mut Value) -> &mut Value {
    let entries = map_mut(root);
    let (_, positions) = entries
        .iter_mut()
        .find(|(k, _)| k.as_str() == Some("positions"))
        .expect("account map carries positions");
    match positions {
        Value::Array(items) => items.first_mut(),
        _ => None,
    }
    .expect("expected positions array with at least one position")
}

fn m(pairs: &[(&str, Value)]) -> Value {
    Value::Map(
        pairs
            .iter()
            .map(|(k, v)| (Value::from(*k), v.clone()))
            .collect(),
    )
}

#[test]
fn engine_vector_preserves_exact_valuation_fields() {
    let view = decode_account_view(&fixture()).expect("engine v2 vector must decode");
    assert_eq!(view.cashout_equity, 1_000_090);
    let position = &view.positions[0];
    assert_eq!(position.valuation_price, Some(55));
    assert_eq!(position.book_restricted, Some(true));
    assert_eq!(position.upnl_now, Some(150));
    assert_eq!(view.orders.len(), 1);
    assert_eq!(view.orders[0].order_id, 77);
    assert_eq!(view.orders[0].remaining_quantity, 4);
    assert!(view.orders[0].post_only);
}

#[test]
fn legacy_orders_are_distinct_from_reported_empty_orders() {
    let legacy = hex::decode(include_str!("../../../conformance/account-v2-legacy.hex").trim())
        .expect("legacy engine fixture must be valid hex");
    let (legacy, orders_available) =
        decode_account_view_with_orders(&legacy).expect("legacy account must decode");
    assert!(!orders_available);
    assert_eq!(legacy.positions[0].valuation_price, Some(55));

    let mut empty = value();
    set_field(&mut empty, "orders", Value::Array(Vec::new()));
    let mut bytes = Vec::new();
    write_value(&mut bytes, &empty).expect("empty orders fixture must encode");
    let (empty, orders_available) =
        decode_account_view_with_orders(&bytes).expect("empty orders must decode");
    assert!(orders_available);
    assert!(empty.orders.is_empty());
}

#[test]
fn a_stale_leg_and_an_unpriced_position_are_kept_apart_from_live_ones() {
    let live = decode_account_view(&fixture()).expect("engine v2 vector must decode");
    assert_eq!(live.positions[0].stale, None);
    assert!(live.unpriced.is_empty());
    assert!(live.totals_complete);
    let mut raw = value();
    set_field(first_position_mut(&mut raw), "stale", Value::from("stale"));
    set_field(
        &mut raw,
        "unpriced",
        Value::Array(vec![
            m(&[
                ("market", Value::from(101_u64)),
                ("side", Value::from("sell")),
                ("entry_price", Value::from(40_u64)),
                ("size", Value::from(2_u64)),
                ("reason", Value::from("no_mark")),
            ]),
            m(&[
                ("market", Value::from(102_u64)),
                ("side", Value::from("buy")),
                ("entry_price", Value::from(1_u64)),
                ("size", Value::from(1_u64)),
                ("reason", Value::from("later")),
            ]),
        ]),
    );
    set_field(&mut raw, "totals_complete", Value::Boolean(false));
    let view = decode(&raw).expect("stale and unpriced map must decode");
    assert_eq!(view.positions[0].stale, Some(Reason::Stale));
    assert_eq!(view.unpriced.len(), 2);
    assert_eq!(view.unpriced[0].reason, Reason::NoMark);
    assert_eq!(view.unpriced[0].entry_price, 40);
    assert_eq!(view.unpriced[1].reason, Reason::Unknown);
    assert!(!view.totals_complete);
}

#[test]
fn older_maps_unknown_fields_and_nullable_values_remain_distinct() {
    let mut raw = value();
    {
        let p = first_position_mut(&mut raw);
        remove_field(p, "valuation_price");
        remove_field(p, "book_restricted");
        set_field(p, "future_field", Value::from(123_u64));
        set_field(p, "upnl_now", Value::Nil);
    }
    set_field(&mut raw, "margin_ratio_bps", Value::Nil);
    let view = decode(&raw).expect("older map must decode");
    assert_eq!(view.positions[0].valuation_price, None);
    assert_eq!(view.positions[0].book_restricted, None);
    assert_eq!(view.positions[0].upnl_now, None);
    assert_eq!(view.margin_ratio_bps, None);
    {
        let p = first_position_mut(&mut raw);
        set_field(p, "valuation_price", Value::from(0_u64));
        set_field(p, "book_restricted", Value::Boolean(false));
    }
    let view = decode(&raw).expect("zero and false must decode");
    assert_eq!(view.positions[0].valuation_price, Some(0));
    assert_eq!(view.positions[0].book_restricted, Some(false));
    {
        let p = first_position_mut(&mut raw);
        set_field(p, "valuation_price", Value::from(u64::MAX));
        set_field(p, "pnl_if_dies", Value::from(i64::MIN));
    }
    let view = decode(&raw).expect("full width integers must decode");
    assert_eq!(view.positions[0].valuation_price, Some(u64::MAX));
    assert_eq!(view.positions[0].pnl_if_dies, i64::MIN);
    set_field(&mut raw, "positions", Value::Array(Vec::new()));
    assert!(decode(&raw)
        .expect("empty account must decode")
        .positions
        .is_empty());
}

#[test]
fn malformed_fields_and_v1_arrays_are_never_silently_accepted() {
    for (field, bad) in [
        ("valuation_price", Value::from(-1_i64)),
        ("valuation_price", Value::from("55")),
        ("valuation_price", Value::F64(1.5)),
        ("book_restricted", Value::from(0_u64)),
    ] {
        let mut raw = value();
        set_field(first_position_mut(&mut raw), field, bad);
        assert!(decode(&raw).is_err(), "malformed {field} must fail");
    }
    let mut null_orders = value();
    set_field(&mut null_orders, "orders", Value::Nil);
    assert!(
        decode(&null_orders).is_err(),
        "null orders field must fail to decode"
    );
    let view = decode_account_view(&fixture()).expect("fixture must decode");
    let positional = rmp_serde::to_vec(&view).expect("positional account must encode");
    assert!(decode_account_view(&positional).is_err());
    let mut trailing = fixture();
    trailing.push(0xc0);
    assert!(decode_account_view(&trailing).is_err());
    assert!(decode_account_view(&[]).is_err());
}
