//! Named bridge view decoding for the Python binding.

use rmpv::Value;
use serde::de::{self, value, Deserializer, IntoDeserializer, Visitor};

use crate::{msgpack, query_v2 as wire};

/// Which bridge route supplied a view.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BridgeReadKind {
    /// Bridge governance state.
    Status,
    /// Operator registry for one epoch.
    Registry,
    /// Pending withdrawals with payouts and votes.
    PendingWithdrawals,
    /// Pending deposits with operator votes.
    PendingDeposits,
    /// Governed payout vault and rent wallet.
    PayoutConfig,
    /// Agreed deposits waiting for credit.
    AgreedDeposits,
    /// Agreed deposits no receipt window can admit.
    ParkedDeposits,
}

/// A decoded bridge view with the wire field names.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(untagged)]
pub enum BridgeRead {
    /// Bridge governance state.
    Status(wire::BridgeStatus),
    /// Operator registry for one epoch.
    Registry(wire::OperatorRegistry),
    /// Page of pending withdrawals.
    PendingWithdrawals(wire::PendingWithdrawalPage),
    /// Page of pending deposits.
    PendingDeposits(wire::PendingDepositPage),
    /// Payout configuration, or `None` while unset.
    PayoutConfig(Option<wire::BridgePayoutConfig>),
    /// Page of agreed deposits waiting for credit.
    AgreedDeposits(wire::QueuedDepositPage),
    /// Page of parked deposits and their causes.
    ParkedDeposits(wire::ParkedDepositPage),
}

// Check only container shapes. The wire types still decode values, required
// fields, defaults and enum variants.
#[derive(Clone, Copy)]
enum NamedShape {
    Map(&'static [(&'static str, NamedShape)]),
    List(&'static NamedShape),
    Optional(&'static NamedShape),
}

use NamedShape::{List, Map, Optional};

const RECORD: NamedShape = Map(&[]);
const DEPOSIT: NamedShape = Map(&[("locator", Optional(&RECORD))]);
const DEPOSIT_CURSOR: NamedShape = Map(&[("locator", RECORD)]);
const DEPOSIT_ROW: NamedShape = Map(&[("locator", Optional(&RECORD)), ("votes", List(&RECORD))]);
const WITHDRAWAL_ROW: NamedShape = Map(&[
    ("withdrawal", RECORD),
    ("payout", Optional(&RECORD)),
    ("votes", List(&RECORD)),
    ("cleared_payouts", List(&RECORD)),
]);
const PARKED_ROW: NamedShape = Map(&[("deposit", DEPOSIT)]);
const QUEUED_ROW: NamedShape = Map(&[("deposit", DEPOSIT)]);

impl NamedShape {
    fn check(self, value: &Value) -> Result<(), String> {
        match (self, value) {
            (Map(children), Value::Map(fields)) => {
                for (key, value) in fields {
                    // `checked_value` already checked every map key.
                    let Some(key) = key.as_str() else {
                        continue;
                    };
                    if let Some((_, shape)) = children.iter().find(|(name, _)| *name == key) {
                        shape
                            .check(value)
                            .map_err(|error| format!("{key}: {error}"))?;
                    }
                }
                Ok(())
            }
            (List(shape), Value::Array(items)) => {
                for (index, item) in items.iter().enumerate() {
                    shape
                        .check(item)
                        .map_err(|error| format!("[{index}]: {error}"))?;
                }
                Ok(())
            }
            (Optional(_), Value::Nil) => Ok(()),
            (Optional(shape), value) => shape.check(value),
            (Map(_), _) => Err("expected a MessagePack field map".to_owned()),
            (List(_), _) => Err("expected a MessagePack array".to_owned()),
        }
    }
}

// Deserialize the checked tree without reparsing bytes. rmpv's enum
// deserializer expects a numeric variant index; bridge views use string tags.
// Recurse with this deserializer so nested enums follow the same rule.
struct WireValue(Value);

impl<'de> IntoDeserializer<'de, value::Error> for WireValue {
    type Deserializer = Self;

    fn into_deserializer(self) -> Self {
        self
    }
}

impl<'de> Deserializer<'de> for WireValue {
    type Error = value::Error;

    fn deserialize_any<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Self::Error> {
        match self.0 {
            Value::Map(fields) => value::MapDeserializer::new(
                fields
                    .into_iter()
                    .map(|(key, value)| (Self(key), Self(value))),
            )
            .deserialize_any(visitor),
            Value::Array(items) => {
                value::SeqDeserializer::new(items.into_iter().map(Self)).deserialize_any(visitor)
            }
            scalar => scalar.deserialize_any(visitor).map_err(de::Error::custom),
        }
    }

    fn deserialize_enum<V: Visitor<'de>>(
        self,
        _name: &'static str,
        _variants: &'static [&'static str],
        visitor: V,
    ) -> Result<V::Value, Self::Error> {
        let tag = self
            .0
            .as_str()
            .ok_or_else(|| de::Error::custom("expected a MessagePack string"))?;
        visitor.visit_enum(value::StrDeserializer::new(tag))
    }

    fn deserialize_option<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Self::Error> {
        if self.0.is_nil() {
            visitor.visit_none()
        } else {
            visitor.visit_some(self)
        }
    }

    fn deserialize_newtype_struct<V: Visitor<'de>>(
        self,
        _name: &'static str,
        visitor: V,
    ) -> Result<V::Value, Self::Error> {
        visitor.visit_newtype_struct(self)
    }

    serde::forward_to_deserialize_any! {
        bool i8 i16 i32 i64 i128 u8 u16 u32 u64 u128 f32 f64 char str string
        bytes byte_buf unit unit_struct seq tuple tuple_struct map struct identifier ignored_any
    }
}

fn field_mut<'a>(record: &'a mut Value, name: &str) -> Option<&'a mut Value> {
    let Value::Map(fields) = record else {
        return None;
    };
    fields
        .iter_mut()
        .find_map(|(key, value)| (key.as_str() == Some(name)).then_some(value))
}

fn normalize(kind: BridgeReadKind, page: &mut Value) {
    match kind {
        BridgeReadKind::PendingWithdrawals => {
            // Older Python clients read an explicit nil as an empty list.
            if let Some(Value::Array(rows)) = field_mut(page, "rows") {
                for row in rows {
                    if let Some(value @ Value::Nil) = field_mut(row, "cleared_payouts") {
                        *value = Value::Array(Vec::new());
                    }
                }
            }
        }
        BridgeReadKind::ParkedDeposits => {
            // The cursor can arrive as bin or as the wire's Vec<u8> array.
            if let Some(cursor) = field_mut(page, "next_cursor") {
                if let Value::Binary(bytes) = cursor {
                    *cursor = Value::Array(bytes.iter().copied().map(Value::from).collect());
                }
            }
        }
        _ => {}
    }
}

/// Decode one MessagePack bridge view. Records must be named maps; fields
/// added by a newer engine are ignored after the MessagePack preflight.
pub fn decode(kind: BridgeReadKind, bytes: &[u8]) -> Result<BridgeRead, String> {
    let mut value = msgpack::checked_value(bytes).map_err(|error| error.to_string())?;
    let shape = match kind {
        BridgeReadKind::Status => None,
        BridgeReadKind::Registry => Some(Map(&[("members", List(&RECORD))])),
        BridgeReadKind::PendingWithdrawals => Some(Map(&[("rows", List(&WITHDRAWAL_ROW))])),
        BridgeReadKind::PendingDeposits => Some(Map(&[
            ("rows", List(&DEPOSIT_ROW)),
            ("next_cursor", Optional(&DEPOSIT_CURSOR)),
        ])),
        BridgeReadKind::PayoutConfig => Some(Optional(&RECORD)),
        BridgeReadKind::AgreedDeposits => Some(Map(&[("rows", List(&QUEUED_ROW))])),
        BridgeReadKind::ParkedDeposits => Some(Map(&[("rows", List(&PARKED_ROW))])),
    };
    normalize(kind, &mut value);
    if let Some(shape) = shape {
        shape.check(&value)?;
    }
    let value = WireValue(value);
    let result = match kind {
        BridgeReadKind::Status => serde_path_to_error::deserialize(value).map(BridgeRead::Status),
        BridgeReadKind::Registry => {
            serde_path_to_error::deserialize(value).map(BridgeRead::Registry)
        }
        BridgeReadKind::PendingWithdrawals => {
            serde_path_to_error::deserialize(value).map(BridgeRead::PendingWithdrawals)
        }
        BridgeReadKind::PendingDeposits => {
            serde_path_to_error::deserialize(value).map(BridgeRead::PendingDeposits)
        }
        BridgeReadKind::PayoutConfig => {
            serde_path_to_error::deserialize(value).map(BridgeRead::PayoutConfig)
        }
        BridgeReadKind::AgreedDeposits => {
            serde_path_to_error::deserialize(value).map(BridgeRead::AgreedDeposits)
        }
        BridgeReadKind::ParkedDeposits => {
            serde_path_to_error::deserialize(value).map(BridgeRead::ParkedDeposits)
        }
    };
    result.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wire_value_decodes_nested_enum_tags_without_a_field_entry(
    ) -> Result<(), Box<dyn std::error::Error>> {
        #[derive(Debug, PartialEq, serde::Deserialize, serde::Serialize)]
        enum Tag {
            #[serde(rename = "on_hold")]
            OnHold,
        }

        #[derive(Debug, PartialEq, serde::Deserialize, serde::Serialize)]
        struct Record {
            tags: Vec<Option<Tag>>,
        }

        let expected = Record {
            tags: vec![Some(Tag::OnHold), None],
        };
        let bytes = rmp_serde::to_vec_named(&expected)?;
        let actual: Record =
            serde_path_to_error::deserialize(WireValue(msgpack::checked_value(&bytes)?))?;
        assert_eq!(actual, expected);
        Ok(())
    }
}
