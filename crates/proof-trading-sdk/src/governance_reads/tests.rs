use super::*;
use rmpv::Value;

fn encoded(v: &Value) -> Vec<u8> {
    let mut out = Vec::new();
    rmpv::encode::write_value(&mut out, v).unwrap();
    out
}
fn authorities(address: Value) -> Value {
    Value::Array(vec![Value::Array(vec![address]); 6])
}
#[test]
fn addresses_are_exact_with_both_wire_encodings() {
    for address in [
        Value::Binary(vec![171; 20]),
        Value::Array(vec![Value::from(171); 20]),
    ] {
        let decoded = decode_authorities(&encoded(&authorities(address))).unwrap();
        assert_eq!(decoded.oracle, vec![Address([171; 20])]);
    }
    for address in [
        Value::Binary(vec![171; 21]),
        Value::Binary(vec![171; 19]),
        Value::Array(vec![Value::from(171); 21]),
        Value::Array(vec![Value::from(true); 20]),
        Value::Array(vec![Value::from(256); 20]),
    ] {
        assert!(decode_authorities(&encoded(&authorities(address))).is_err());
    }
}
#[test]
fn authority_shapes_and_bounds_are_enforced() {
    assert!(decode_authorities(&encoded(&Value::Array(vec![]))).is_err());
    let list = Value::Array(vec![Value::Binary(vec![0; 20]); 4096]);
    assert!(decode_authorities(&encoded(&Value::Array(vec![list; 6]))).is_ok());
    let list = Value::Array(vec![Value::Binary(vec![0; 20]); 4097]);
    assert!(decode_authorities(&encoded(&Value::Array(vec![list; 6]))).is_err());
    assert!(decode_authorities(&vec![0; MAX_GOVERNANCE_READ_BYTES + 1]).is_err());
    let mut bytes = encoded(&Value::Array(vec![Value::Array(vec![]); 6]));
    bytes.push(0);
    assert!(decode_authorities(&bytes).is_err());
}
#[test]
fn liquidation_uses_wire_default_and_exact_ranges_shapes() {
    let mut config = vec![
        Value::from(u32::MAX),
        Value::Array(vec![0.into(), 0.into()]),
        0.into(),
        0.into(),
        0.into(),
    ];
    let pair = |c| Value::Array(vec![Value::from(u64::MAX), Value::Array(c)]);
    let (sequence, value) = decode_liquidation_config(&encoded(&pair(config.clone()))).unwrap();
    assert_eq!(sequence.0, u64::MAX);
    assert_eq!(value.takeover_discount_bps.0, 50);
    config.push(75.into());
    assert_eq!(
        decode_liquidation_config(&encoded(&pair(config.clone())))
            .unwrap()
            .1
            .takeover_discount_bps
            .0,
        75
    );
    let (_, value) = decode_liquidation_config(&encoded(&pair(config.clone()))).unwrap();
    assert_eq!(
        (
            value.fund_limits.gross_bps.0,
            value.fund_limits.market_bps.0
        ),
        (10_000, 5_000)
    );
    config.push(Value::Array(vec![8_000.into(), 2_000.into()]));
    let (_, value) = decode_liquidation_config(&encoded(&pair(config.clone()))).unwrap();
    assert_eq!(
        (
            value.fund_limits.gross_bps.0,
            value.fund_limits.market_bps.0
        ),
        (8_000, 2_000)
    );
    config[6] = 0.into();
    assert!(decode_liquidation_config(&encoded(&pair(config.clone()))).is_err());
    config[6] = Value::Array(vec![8_000.into()]);
    assert!(decode_liquidation_config(&encoded(&pair(config.clone()))).is_err());
    config[6] = Value::Array(vec![8_000.into(), 2_000.into()]);
    config.push(0.into());
    assert!(decode_liquidation_config(&encoded(&pair(config.clone()))).is_err());
    config.truncate(6);
    config[0] = Value::from(u64::from(u32::MAX) + 1);
    assert!(decode_liquidation_config(&encoded(&pair(config))).is_err());
    assert!(decode_liquidation_config(&[0x92, 0xcb, 0, 0, 0, 0, 0, 0, 0, 0, 0x90]).is_err());
}

/// The oracle list is the second slot; the five retired slots are validated
/// and dropped, whether empty (protocol 20) or not (an earlier node).
#[test]
fn only_the_oracle_slot_is_returned() {
    let list = |byte: u8| Value::Array(vec![Value::Binary(vec![byte; 20])]);
    let sets: Vec<Value> = (1..=6).map(list).collect();
    let decoded = decode_authorities(&encoded(&Value::Array(sets))).unwrap();
    assert_eq!(
        decoded,
        Authorities {
            oracle: vec![Address([2; 20])]
        }
    );

    let mut sets = vec![Value::Array(vec![]); 6];
    sets[1] = list(9);
    let decoded = decode_authorities(&encoded(&Value::Array(sets))).unwrap();
    assert_eq!(decoded.oracle, vec![Address([9; 20])]);

    let mut sets = vec![Value::Array(vec![]); 6];
    sets[3] = Value::Array(vec![Value::Binary(vec![0; 19])]);
    assert!(decode_authorities(&encoded(&Value::Array(sets))).is_err());
}

#[test]
fn engine_array_address_sets_obey_entry_and_total_byte_limits() {
    let address = Value::Array(vec![Value::from(171); 20]);
    let mut sets = vec![Value::Array(vec![]); 6];
    sets[1] = Value::Array(vec![address.clone(); MAX_AUTHORITY_SET_ENTRIES]);
    let decoded = decode_authorities(&encoded(&Value::Array(sets.clone()))).unwrap();
    assert_eq!(decoded.oracle.len(), MAX_AUTHORITY_SET_ENTRIES);
    assert_eq!(decoded.oracle.last().unwrap().0, [171; 20]);

    sets[1] = Value::Array(vec![address.clone(); MAX_AUTHORITY_SET_ENTRIES + 1]);
    assert!(decode_authorities(&encoded(&Value::Array(sets))).is_err());

    let full = Value::Array(vec![
        Value::Array(vec![address; MAX_AUTHORITY_SET_ENTRIES]);
        6
    ]);
    let bytes = encoded(&full);
    assert!(bytes.len() > MAX_GOVERNANCE_READ_BYTES);
    assert!(decode_authorities(&bytes).is_err());
}
