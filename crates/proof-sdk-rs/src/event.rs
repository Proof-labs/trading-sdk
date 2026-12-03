//! Typed engine events, from a transaction's receipt or the account feed.
//!
//! The engine writes each event as string attributes: numbers are decimal
//! strings, `""` means absent, and a client order id of `"0"` is the engine's
//! "none". [`Event::from`] reads them once, so a bot matches on [`Event`]
//! instead of string keys. A kind this version does not type stays raw as
//! [`Event::Other`]; a kind it types whose attributes do not read stays raw as
//! [`Event::Malformed`], so a bad fill is never mistaken for an unknown event.

use std::fmt;
use std::str::FromStr;

use proof_trading_sdk::gateway::{TxAttribute, TxEvent};
use proof_trading_sdk::types::ConversionFallbackReason as WireFallbackReason;
use proof_trading_sdk::types::UnfilledReason as WireUnfilledReason;
use proof_trading_sdk::types::{
    CancelTarget, EventId, MarketId, OrderId, Outcome, Side, TimeInForce,
};

use crate::address::Address;
use crate::exchange::EngineError;

/// What happened, by engine event.
#[derive(Clone, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub enum Event {
    /// `trade_executed`: a fill.
    Fill(Fill),
    /// `orders_placed`: what each order of one `PlaceOrders`, each leg of a
    /// basket, or a cancel-replace's replacement did: rested, executed or
    /// rejected.
    OrdersPlaced(OrdersPlaced),
    /// `orders_cancelled`: resting orders that left one owner's book for one
    /// reason, and for a cancel action, each entry it refused.
    OrdersCancelled(OrdersCancelled),
    /// `orders_amended`: what each entry of one `AmendOrders` did: amended in
    /// place or refused.
    OrdersAmended(OrdersAmended),
    /// `order_placed`: no longer emitted (see [`Event::OrdersPlaced`]); read
    /// for stored history.
    OrderPlaced(OrderPlaced),
    /// `order_cancelled`: no longer emitted (see [`Event::OrdersCancelled`]);
    /// read for stored history.
    OrderCancelled(OrderCancelled),
    /// `order_amended`: a resting order's price or size changed in place.
    OrderAmended(OrderAmended),
    /// `order_rejected`: no longer emitted (a refusal is a
    /// [`PlacementOutcome::Rejected`] entry of [`Event::OrdersPlaced`]); read
    /// for stored history.
    OrderRejected(OrderRejected),
    /// `market_order_processed`: no longer emitted (see
    /// [`PlacementOutcome::Executed`]); read for stored history.
    MarketOrderProcessed(MarketOrderProcessed),
    /// `position_updated`: a position's size or entry changed.
    PositionUpdated(PositionUpdated),
    /// `position_closed`: a position went flat.
    PositionClosed(PositionClosed),
    /// `funding_settled`: a funding payment.
    FundingSettled(FundingSettled),
    /// `deposited`: collateral arrived.
    Deposited(Deposited),
    /// `event_resolved`: an event resolved.
    EventResolved(EventResolved),
    /// `prediction_settled`: a Yes/No position was paid out in cash.
    PredictionSettled(PredictionSettled),
    /// `condition_met`: a conditional position's branch won; it settled.
    ConditionMet(ConditionMet),
    /// `condition_not_met`: a conditional position's branch lost; it was
    /// removed with no cash movement.
    ConditionNotMet(ConditionNotMet),
    /// `position_triggers_invalidated`: a position's stop/take-profit pair
    /// was dropped.
    PositionTriggersInvalidated(PositionTriggersInvalidated),
    /// An event kind this version does not type, as received.
    Other(TxEvent),
    /// One of the kinds above whose attributes did not read (a required
    /// attribute missing, or a value that does not parse), as received.
    Malformed(TxEvent),
}

/// `trade_executed`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Fill {
    pub fill_id: u64,
    pub market: MarketId,
    /// micro-USDC.
    pub price: u64,
    pub quantity: u64,
    pub maker_owner: Address,
    pub taker_owner: Address,
    /// The resting order's side; the taker traded the other way.
    pub maker_side: Side,
    pub maker_order_id: OrderId,
    pub taker_order_id: OrderId,
    pub maker_client_order_id: Option<u64>,
    pub taker_client_order_id: Option<u64>,
    /// micro-USDC; negative is a rebate.
    pub maker_fee: i64,
    pub taker_fee: i64,
}

impl Fill {
    /// The aggressing order's side: always the opposite of `maker_side`.
    #[must_use]
    pub fn taker_side(&self) -> Side {
        opposite(self.maker_side)
    }
}

/// `orders_placed`: one per `PlaceOrders`, every order in the order sent.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OrdersPlaced {
    pub owner: Address,
    pub orders: Vec<OrderPlacement>,
}

/// How one order of an [`OrdersPlaced`] ended.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OrderPlacement {
    pub market: MarketId,
    pub client_order_id: Option<u64>,
    pub outcome: PlacementOutcome,
}

/// What became of one placed order.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PlacementOutcome {
    /// Accepted, with `quantity` left resting on the book.
    Resting {
        order_id: OrderId,
        side: Side,
        price: u64,
        quantity: u64,
        time_in_force: TimeInForce,
        post_only: bool,
        reduce_only: bool,
    },
    /// Accepted and done without resting: filled in full, or an IOC or
    /// market order whose remainder was dropped. `filled_quantity` may be 0;
    /// `unfilled` says why less than `requested_quantity` filled.
    Executed {
        order_id: OrderId,
        requested_quantity: u64,
        filled_quantity: u64,
        unfilled: Option<UnfilledReason>,
    },
    /// Refused; it wrote nothing. Read from the code alone, as
    /// [`OrderRejected::error`] is.
    Rejected(EngineError),
}

/// Why an executed order filled less than it asked for. Advisory: the
/// quantities are the result, so a reason newer than this SDK still reads.
#[derive(Clone, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub enum UnfilledReason {
    /// A reason the engine's wire names.
    Known(WireUnfilledReason),
    /// A reason this version does not name, as the engine wrote it.
    Other(String),
}

impl From<&str> for UnfilledReason {
    fn from(s: &str) -> Self {
        use WireUnfilledReason as W;
        // Matched against the wire's own spellings, so the two can't drift.
        [W::ReduceOnlyCap, W::SelfTrade, W::NoLiquidity, W::MarginCap]
            .into_iter()
            .find(|w| w.to_string() == s)
            .map_or_else(|| Self::Other(s.to_owned()), Self::Known)
    }
}

impl fmt::Display for UnfilledReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Known(w) => w.fmt(f),
            Self::Other(s) => f.write_str(s),
        }
    }
}

/// `orders_cancelled`: one per cancel action or cause and owner.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OrdersCancelled {
    pub owner: Address,
    pub reason: CancelReason,
    pub orders: Vec<OrderCancellation>,
}

/// One entry of an [`OrdersCancelled`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OrderCancellation {
    /// The order left the book.
    Cancelled {
        order_id: OrderId,
        market: MarketId,
        client_order_id: Option<u64>,
        original_quantity: u64,
        remaining_quantity: u64,
        filled_quantity: u64,
    },
    /// A requested cancel that removed nothing. Read from the code alone.
    Refused {
        target: CancelTarget,
        error: EngineError,
    },
}

/// `orders_amended`: one per `AmendOrders`, every entry in the order sent.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OrdersAmended {
    pub owner: Address,
    pub orders: Vec<OrderAmendment>,
}

/// One entry of an [`OrdersAmended`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OrderAmendment {
    /// The resting order was amended in place.
    Amended {
        order_id: OrderId,
        market: MarketId,
        side: Side,
        old_price: u64,
        new_price: u64,
        old_quantity: u64,
        new_quantity: u64,
        remaining_quantity: u64,
        filled_quantity: u64,
        queue_priority_reset: bool,
        client_order_id: Option<u64>,
    },
    /// A requested amend that modified nothing. Read from the code alone.
    Refused {
        order_id: OrderId,
        error: EngineError,
    },
}

/// `order_placed` (stored history only).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct OrderPlaced {
    pub owner: Address,
    pub order_id: OrderId,
    pub market: MarketId,
    pub side: Side,
    pub price: u64,
    pub quantity: u64,
    pub client_order_id: Option<u64>,
    pub post_only: bool,
    pub reduce_only: bool,
    pub time_in_force: TimeInForce,
}

/// `order_cancelled` (stored history only).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OrderCancelled {
    pub owner: Address,
    pub order_id: OrderId,
    pub market: MarketId,
    pub client_order_id: Option<u64>,
    pub original_quantity: u64,
    pub filled_quantity: u64,
    pub remaining_quantity: u64,
    pub reason: CancelReason,
}

/// Why a resting order left the book.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum CancelReason {
    /// The owner (or its agent) cancelled it.
    UserRequested,
    Expired,
    AdminForce,
    Liquidation,
    /// An engine upgrade moved its book and the order would have crossed.
    Upgrade,
    /// A reduce-only order had no position left to reduce.
    ReduceOnly,
    /// The maker could not pay its side of a fill.
    Unfunded,
    /// The fill would have left the maker below maintenance.
    InsufficientMargin,
    /// The maker's own position cap refused the fill.
    MakerRefused,
    /// A reason this version does not name, as the engine wrote it.
    Other(String),
}

impl CancelReason {
    /// The engine's name for the reason, e.g. `user_requested`.
    #[must_use]
    pub fn as_str(&self) -> &str {
        match self {
            Self::UserRequested => "user_requested",
            Self::Expired => "expired",
            Self::AdminForce => "admin_force",
            Self::Liquidation => "liquidation",
            Self::Upgrade => "upgrade",
            Self::ReduceOnly => "reduce_only",
            Self::Unfunded => "unfunded",
            Self::InsufficientMargin => "insufficient_margin",
            Self::MakerRefused => "maker_refused",
            Self::Other(s) => s,
        }
    }
}

impl From<&str> for CancelReason {
    fn from(s: &str) -> Self {
        match s {
            "user_requested" => Self::UserRequested,
            "expired" => Self::Expired,
            "admin_force" => Self::AdminForce,
            "liquidation" => Self::Liquidation,
            "upgrade" => Self::Upgrade,
            "reduce_only" => Self::ReduceOnly,
            "unfunded" => Self::Unfunded,
            "insufficient_margin" => Self::InsufficientMargin,
            "maker_refused" => Self::MakerRefused,
            other => Self::Other(other.to_owned()),
        }
    }
}

impl fmt::Display for CancelReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// `order_amended`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct OrderAmended {
    pub owner: Address,
    pub order_id: OrderId,
    pub market: MarketId,
    pub side: Side,
    pub client_order_id: Option<u64>,
    pub old_price: u64,
    pub new_price: u64,
    pub old_quantity: u64,
    pub new_quantity: u64,
    pub filled_quantity: u64,
    pub remaining_quantity: u64,
    /// The amend cost the order its queue position.
    pub queue_priority_reset: bool,
}

/// `order_rejected` (stored history only).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct OrderRejected {
    pub owner: Address,
    pub market: MarketId,
    pub client_order_id: Option<u64>,
    /// Read from the code alone: the event carries no log, so a code 50 is
    /// always `SlippageExceeded`, including one an engine from before the
    /// open-interest renumbering wrote.
    pub error: EngineError,
}

/// `market_order_processed` (stored history only).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MarketOrderProcessed {
    pub owner: Address,
    pub order_id: OrderId,
    pub market: MarketId,
    pub side: Side,
    pub requested_quantity: u64,
    pub filled_quantity: u64,
    pub client_order_id: Option<u64>,
    /// Why part went unfilled, when it did.
    pub unfilled_reason: Option<String>,
}

/// `position_updated`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PositionUpdated {
    /// The account it happened to. One transaction can touch several (a
    /// fill updates the maker's position as well as the taker's).
    pub owner: Address,
    pub market: MarketId,
    pub side: Side,
    pub size: u64,
    pub entry_price: u64,
    /// Gross PnL this change realized, in micro-USDC: the closed part of a
    /// partial close or of an insurance-fund takeover netting, or a gain
    /// realized in place to pay a resolution deficit. Its closed funding debt
    /// is reported in `FundingSettled`. Zero when nothing is closed.
    pub realized_pnl: i64,
}

/// `position_closed`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PositionClosed {
    pub owner: Address,
    pub market: MarketId,
    pub realized_pnl: i64,
}

/// `funding_settled`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FundingSettled {
    pub owner: Address,
    pub market: MarketId,
    /// micro-USDC; positive is paid to this account.
    pub payment: i64,
}

/// `deposited`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Deposited {
    pub owner: Address,
    pub amount: u64,
    pub new_balance: u64,
}

/// `event_resolved`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct EventResolved {
    pub event_id: EventId,
    pub outcome: Outcome,
    pub timestamp_ms: u64,
}

/// `prediction_settled`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PredictionSettled {
    pub event_id: EventId,
    pub market: MarketId,
    pub owner: Address,
    pub side: Side,
    pub size: u64,
    /// The Yes share's payoff in micro-USDC, whichever side `side` is.
    pub payoff_per_share: u64,
    /// micro-USDC; the signed amount the position settled for.
    pub cash_delta: i64,
    /// micro-USDC; the part of this loss the pool's insurance fund paid for
    /// the owner. 0 when absent, as on blocks before proof-wire 14.
    pub fund_charged: u64,
}

/// `condition_met`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ConditionMet {
    pub event_id: EventId,
    pub market: MarketId,
    pub owner: Address,
    pub side: Side,
    pub size: u64,
    pub entry_price: u64,
    /// The underlying's oracle price at settlement.
    pub settlement_price: u64,
    /// micro-USDC, paid to this account.
    pub realized_pnl: i64,
    /// The size that became a perpetual position at `settlement_price`:
    /// all of `size`, or 0.
    pub converted_size: u64,
    /// Why a winner was paid in cash instead of converting; `None` when it
    /// converted or lost.
    pub fallback_reason: Option<ConversionFallbackReason>,
    /// micro-USDC; the part of this loss the pool's insurance fund paid for
    /// the owner. 0 when absent, as on blocks before proof-wire 14.
    pub fund_charged: u64,
}

/// Why a winning conditional position was paid in cash instead of
/// converting into a perpetual position.
#[derive(Clone, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub enum ConversionFallbackReason {
    /// A reason the engine's wire names.
    Known(WireFallbackReason),
    /// A reason this version does not name, as the engine wrote it.
    Other(String),
}

impl From<&str> for ConversionFallbackReason {
    fn from(s: &str) -> Self {
        use WireFallbackReason as W;
        // Matched against the wire's own spellings, so the two can't drift.
        [
            W::MaintenanceMargin,
            W::PositionSizeCap,
            W::OpenInterestCap,
            W::CannotPriceOrMargin,
            W::InsufficientBalance,
        ]
        .into_iter()
        .find(|w| w.to_string() == s)
        .map_or_else(|| Self::Other(s.to_owned()), Self::Known)
    }
}

impl fmt::Display for ConversionFallbackReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Known(w) => w.fmt(f),
            Self::Other(s) => f.write_str(s),
        }
    }
}

/// `condition_not_met`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ConditionNotMet {
    pub event_id: EventId,
    pub market: MarketId,
    pub owner: Address,
    pub side: Side,
    pub size: u64,
}

/// `position_triggers_invalidated`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PositionTriggersInvalidated {
    pub owner: Address,
    pub market: MarketId,
    pub position_epoch: u64,
    pub group_id: crate::TriggerGroupId,
    /// `None` when the engine did not state one (code 0, or older events).
    pub reason: Option<TriggerInvalidation>,
}

/// Why a position's triggers were dropped.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub enum TriggerInvalidation {
    /// The position went flat.
    PositionFlat,
    /// The position flipped side.
    SideFlip,
    /// The position's event resolved.
    EventResolution,
    /// A nonzero code this version does not know.
    Other(u8),
}

impl TriggerInvalidation {
    /// The reason for an engine `invalidation_reason` code; `None` for 0,
    /// which the engine writes when it states no reason.
    #[must_use]
    pub fn from_code(code: u8) -> Option<Self> {
        match code {
            0 => None,
            1 => Some(Self::PositionFlat),
            2 => Some(Self::SideFlip),
            3 => Some(Self::EventResolution),
            other => Some(Self::Other(other)),
        }
    }
}

// -- decoding ------------------------------------------------------------------

/// Reads the engine's string attributes.
///
/// Every attribute the engine always writes is required: present and
/// parsing, or the event is malformed. Only the ones it writes as `""` for
/// none are optional (client order ids, `unfilled_reason`; an absent
/// `time_in_force` reads as GTC), and a value that is there must still parse.
struct Attrs<'a>(&'a [TxAttribute]);

impl Attrs<'_> {
    fn str(&self, key: &str) -> Option<&str> {
        self.0
            .iter()
            .find(|a| a.key == key)
            .map(|a| a.value.as_str())
    }
    fn parse<T: FromStr>(&self, key: &str) -> Option<T> {
        self.str(key)?.parse().ok()
    }
    /// `Some(None)` when absent or empty, `None` when present and unreadable.
    fn opt<T: FromStr>(&self, key: &str) -> Option<Option<T>> {
        match self.str(key) {
            None | Some("") => Some(None),
            Some(s) => s.parse().ok().map(Some),
        }
    }
    fn u64(&self, key: &str) -> Option<u64> {
        self.parse(key)
    }
    fn market(&self, key: &str) -> Option<MarketId> {
        self.parse(key)
    }
    fn event_id(&self, key: &str) -> Option<EventId> {
        self.parse(key).map(EventId)
    }
    fn side(&self, key: &str) -> Option<Side> {
        side(self.str(key)?)
    }
    fn address(&self, key: &str) -> Option<Address> {
        self.parse(key)
    }
    /// A client order id: absent, `""` and `"0"` all mean none.
    fn client_order_id(&self, key: &str) -> Option<Option<u64>> {
        Some(self.opt::<u64>(key)?.filter(|&id| id != 0))
    }
    /// A string that is absent when empty.
    fn text(&self, key: &str) -> Option<String> {
        self.str(key).filter(|s| !s.is_empty()).map(str::to_owned)
    }
    /// A list attribute: a JSON array of objects of string values, each
    /// read by `entry`. One unreadable entry makes the list unreadable.
    fn list<T>(&self, key: &str, entry: fn(&Attrs<'_>) -> Option<T>) -> Option<Vec<T>> {
        let objects: Vec<serde_json::Map<String, serde_json::Value>> =
            serde_json::from_str(self.str(key)?).ok()?;
        objects
            .into_iter()
            .map(|object| {
                let attributes = object
                    .into_iter()
                    .map(|(key, value)| {
                        Some(TxAttribute {
                            key,
                            value: value.as_str()?.to_owned(),
                        })
                    })
                    .collect::<Option<Vec<_>>>()?;
                entry(&Attrs(&attributes))
            })
            .collect()
    }
    fn time_in_force(&self, key: &str) -> Option<TimeInForce> {
        match self.str(key) {
            None | Some("") => Some(TimeInForce::default()),
            Some("gtc" | "Gtc") => Some(TimeInForce::Gtc),
            Some("ioc" | "Ioc") => Some(TimeInForce::Ioc),
            Some("fok" | "Fok") => Some(TimeInForce::Fok),
            Some(_) => None,
        }
    }
}

fn side(s: &str) -> Option<Side> {
    match s {
        "buy" | "Buy" | "bid" => Some(Side::Buy),
        "sell" | "Sell" | "ask" => Some(Side::Sell),
        _ => None,
    }
}

const fn opposite(side: Side) -> Side {
    match side {
        Side::Buy => Side::Sell,
        Side::Sell => Side::Buy,
    }
}

impl From<TxEvent> for Event {
    fn from(raw: TxEvent) -> Self {
        match typed(&raw.kind, &Attrs(&raw.attributes)) {
            Some(Some(event)) => event,
            Some(None) => Event::Malformed(raw),
            None => Event::Other(raw),
        }
    }
}

#[cfg(any(feature = "ws", test))]
/// A feed payload (a JSON object of attributes) as the raw event `kind`.
/// Non-string values keep their JSON text.
pub(crate) fn raw_from_json(kind: &str, payload: &serde_json::Value) -> TxEvent {
    use serde_json::Value;
    let attributes = payload
        .as_object()
        .into_iter()
        .flatten()
        .map(|(key, value)| TxAttribute {
            key: key.clone(),
            value: match value {
                Value::String(s) => s.clone(),
                Value::Null => String::new(),
                v => v.to_string(),
            },
        })
        .collect();
    TxEvent {
        kind: kind.to_owned(),
        attributes,
    }
}

/// `None` for a kind this version does not type; `Some(None)` for a typed
/// kind whose attributes do not read.
fn typed(event_type: &str, a: &Attrs<'_>) -> Option<Option<Event>> {
    Some(match event_type {
        "trade_executed" => fill(a).map(Event::Fill),
        "orders_placed" => orders_placed(a).map(Event::OrdersPlaced),
        "orders_cancelled" => orders_cancelled(a).map(Event::OrdersCancelled),
        "orders_amended" => orders_amended(a).map(Event::OrdersAmended),
        "order_placed" => order_placed(a).map(Event::OrderPlaced),
        "order_cancelled" => order_cancelled(a).map(Event::OrderCancelled),
        "order_amended" => order_amended(a).map(Event::OrderAmended),
        "order_rejected" => order_rejected(a).map(Event::OrderRejected),
        "market_order_processed" => market_order_processed(a).map(Event::MarketOrderProcessed),
        "position_updated" => position_updated(a).map(Event::PositionUpdated),
        "position_closed" => position_closed(a).map(Event::PositionClosed),
        "funding_settled" => funding_settled(a).map(Event::FundingSettled),
        "deposited" => deposited(a).map(Event::Deposited),
        "event_resolved" => event_resolved(a).map(Event::EventResolved),
        "prediction_settled" => prediction_settled(a).map(Event::PredictionSettled),
        "condition_met" => condition_met(a).map(Event::ConditionMet),
        "condition_not_met" => condition_not_met(a).map(Event::ConditionNotMet),
        "position_triggers_invalidated" => {
            position_triggers_invalidated(a).map(Event::PositionTriggersInvalidated)
        }
        _ => return None,
    })
}

fn fill(a: &Attrs<'_>) -> Option<Fill> {
    Some(Fill {
        fill_id: a.u64("fill_id")?,
        market: a.market("market")?,
        price: a.u64("price")?,
        quantity: a.u64("quantity")?,
        maker_owner: a.address("maker_owner")?,
        taker_owner: a.address("taker_owner")?,
        maker_side: a.side("maker_side")?,
        maker_order_id: a.u64("maker_order_id")?,
        taker_order_id: a.u64("taker_order_id")?,
        maker_client_order_id: a.client_order_id("maker_client_order_id")?,
        taker_client_order_id: a.client_order_id("taker_client_order_id")?,
        maker_fee: a.parse("maker_fee")?,
        taker_fee: a.parse("taker_fee")?,
    })
}

fn orders_placed(a: &Attrs<'_>) -> Option<OrdersPlaced> {
    Some(OrdersPlaced {
        owner: a.address("owner")?,
        orders: a.list("orders", placement)?,
    })
}

fn placement(a: &Attrs<'_>) -> Option<OrderPlacement> {
    let outcome = match a.str("outcome")? {
        "resting" => PlacementOutcome::Resting {
            order_id: a.u64("order_id")?,
            side: a.side("side")?,
            price: a.u64("price")?,
            quantity: a.u64("quantity")?,
            time_in_force: a.time_in_force("time_in_force")?,
            post_only: a.parse("post_only")?,
            reduce_only: a.parse("reduce_only")?,
        },
        "executed" => PlacementOutcome::Executed {
            order_id: a.u64("order_id")?,
            requested_quantity: a.u64("requested_quantity")?,
            filled_quantity: a.u64("filled_quantity")?,
            unfilled: match a.str("unfilled") {
                None | Some("") => None,
                Some(reason) => Some(UnfilledReason::from(reason)),
            },
        },
        "rejected" => PlacementOutcome::Rejected(EngineError::new(a.parse("code")?, None)),
        _ => return None,
    };
    Some(OrderPlacement {
        market: a.market("market")?,
        client_order_id: a.client_order_id("client_order_id")?,
        outcome,
    })
}

fn orders_cancelled(a: &Attrs<'_>) -> Option<OrdersCancelled> {
    Some(OrdersCancelled {
        owner: a.address("owner")?,
        reason: CancelReason::from(a.str("reason")?),
        orders: a.list("orders", cancellation)?,
    })
}

fn cancellation(a: &Attrs<'_>) -> Option<OrderCancellation> {
    match a.str("outcome")? {
        "cancelled" => Some(OrderCancellation::Cancelled {
            order_id: a.u64("order_id")?,
            market: a.market("market")?,
            client_order_id: a.client_order_id("client_order_id")?,
            original_quantity: a.u64("original_quantity")?,
            remaining_quantity: a.u64("remaining_quantity")?,
            filled_quantity: a.u64("filled_quantity")?,
        }),
        "refused" => Some(OrderCancellation::Refused {
            target: match a.str("order_id") {
                Some(_) => CancelTarget::OrderId(a.u64("order_id")?),
                None => CancelTarget::ClientOrderId(a.u64("client_order_id")?),
            },
            error: EngineError::new(a.parse("code")?, None),
        }),
        _ => None,
    }
}

fn orders_amended(a: &Attrs<'_>) -> Option<OrdersAmended> {
    Some(OrdersAmended {
        owner: a.address("owner")?,
        orders: a.list("orders", amendment)?,
    })
}

fn amendment(a: &Attrs<'_>) -> Option<OrderAmendment> {
    match a.str("outcome")? {
        "amended" => Some(OrderAmendment::Amended {
            order_id: a.u64("order_id")?,
            market: a.market("market")?,
            side: a.side("side")?,
            old_price: a.u64("old_price")?,
            new_price: a.u64("new_price")?,
            old_quantity: a.u64("old_quantity")?,
            new_quantity: a.u64("new_quantity")?,
            remaining_quantity: a.u64("remaining_quantity")?,
            filled_quantity: a.u64("filled_quantity")?,
            queue_priority_reset: a.parse("queue_priority_reset")?,
            client_order_id: a.client_order_id("client_order_id")?,
        }),
        "refused" => Some(OrderAmendment::Refused {
            order_id: a.u64("order_id")?,
            error: EngineError::new(a.parse("code")?, None),
        }),
        _ => None,
    }
}

fn order_placed(a: &Attrs<'_>) -> Option<OrderPlaced> {
    Some(OrderPlaced {
        owner: a.address("owner")?,
        order_id: a.u64("order_id")?,
        market: a.market("market")?,
        side: a.side("side")?,
        price: a.u64("price")?,
        quantity: a.u64("quantity")?,
        client_order_id: a.client_order_id("client_order_id")?,
        post_only: a.parse("post_only")?,
        reduce_only: a.parse("reduce_only")?,
        time_in_force: a.time_in_force("time_in_force")?,
    })
}

fn order_cancelled(a: &Attrs<'_>) -> Option<OrderCancelled> {
    Some(OrderCancelled {
        owner: a.address("owner")?,
        order_id: a.u64("order_id")?,
        market: a.market("market")?,
        client_order_id: a.client_order_id("client_order_id")?,
        original_quantity: a.u64("original_quantity")?,
        filled_quantity: a.u64("filled_quantity")?,
        remaining_quantity: a.u64("remaining_quantity")?,
        reason: CancelReason::from(a.str("reason")?),
    })
}

fn order_amended(a: &Attrs<'_>) -> Option<OrderAmended> {
    Some(OrderAmended {
        owner: a.address("owner")?,
        order_id: a.u64("order_id")?,
        market: a.market("market")?,
        side: a.side("side")?,
        client_order_id: a.client_order_id("client_order_id")?,
        old_price: a.u64("old_price")?,
        new_price: a.u64("new_price")?,
        old_quantity: a.u64("old_quantity")?,
        new_quantity: a.u64("new_quantity")?,
        filled_quantity: a.u64("filled_quantity")?,
        remaining_quantity: a.u64("remaining_quantity")?,
        queue_priority_reset: a.parse("queue_priority_reset")?,
    })
}

fn order_rejected(a: &Attrs<'_>) -> Option<OrderRejected> {
    let code: u32 = a.parse("code")?;
    Some(OrderRejected {
        owner: a.address("owner")?,
        market: a.market("market")?,
        client_order_id: a.client_order_id("client_order_id")?,
        error: EngineError::new(code, None),
    })
}

fn market_order_processed(a: &Attrs<'_>) -> Option<MarketOrderProcessed> {
    Some(MarketOrderProcessed {
        owner: a.address("owner")?,
        order_id: a.u64("order_id")?,
        market: a.market("market")?,
        side: a.side("side")?,
        requested_quantity: a.u64("requested_quantity")?,
        filled_quantity: a.u64("filled_quantity")?,
        client_order_id: a.client_order_id("client_order_id")?,
        unfilled_reason: a.text("unfilled_reason"),
    })
}

fn position_updated(a: &Attrs<'_>) -> Option<PositionUpdated> {
    Some(PositionUpdated {
        owner: a.address("owner")?,
        market: a.market("market")?,
        side: a.side("side")?,
        size: a.u64("size")?,
        entry_price: a.u64("entry_price")?,
        realized_pnl: a.parse("realized_pnl")?,
    })
}

fn position_closed(a: &Attrs<'_>) -> Option<PositionClosed> {
    Some(PositionClosed {
        owner: a.address("owner")?,
        market: a.market("market")?,
        realized_pnl: a.parse("realized_pnl")?,
    })
}

fn funding_settled(a: &Attrs<'_>) -> Option<FundingSettled> {
    Some(FundingSettled {
        owner: a.address("owner")?,
        market: a.market("market")?,
        payment: a.parse("payment")?,
    })
}

fn deposited(a: &Attrs<'_>) -> Option<Deposited> {
    Some(Deposited {
        owner: a.address("owner")?,
        amount: a.u64("amount")?,
        new_balance: a.u64("new_balance")?,
    })
}

fn event_resolved(a: &Attrs<'_>) -> Option<EventResolved> {
    Some(EventResolved {
        event_id: a.event_id("event_id")?,
        outcome: match a.str("outcome")? {
            "yes" => Outcome::Yes,
            "no" => Outcome::No,
            "void" => Outcome::Void,
            _ => return None,
        },
        timestamp_ms: a.u64("timestamp_ms")?,
    })
}

fn prediction_settled(a: &Attrs<'_>) -> Option<PredictionSettled> {
    Some(PredictionSettled {
        event_id: a.event_id("event_id")?,
        market: a.market("market")?,
        owner: a.address("owner")?,
        side: a.side("side")?,
        size: a.u64("size")?,
        payoff_per_share: a.u64("payoff_per_share")?,
        cash_delta: a.parse("cash_delta")?,
        fund_charged: a.opt("fund_charged")?.unwrap_or(0),
    })
}

fn condition_met(a: &Attrs<'_>) -> Option<ConditionMet> {
    Some(ConditionMet {
        event_id: a.event_id("event_id")?,
        market: a.market("market")?,
        owner: a.address("owner")?,
        side: a.side("side")?,
        size: a.u64("size")?,
        entry_price: a.u64("entry_price")?,
        settlement_price: a.u64("settlement_price")?,
        realized_pnl: a.parse("realized_pnl")?,
        converted_size: a.opt("converted_size")?.unwrap_or(0),
        fallback_reason: a
            .text("fallback_reason")
            .map(|r| ConversionFallbackReason::from(r.as_str())),
        fund_charged: a.opt("fund_charged")?.unwrap_or(0),
    })
}

fn condition_not_met(a: &Attrs<'_>) -> Option<ConditionNotMet> {
    Some(ConditionNotMet {
        event_id: a.event_id("event_id")?,
        market: a.market("market")?,
        owner: a.address("owner")?,
        side: a.side("side")?,
        size: a.u64("size")?,
    })
}

fn position_triggers_invalidated(a: &Attrs<'_>) -> Option<PositionTriggersInvalidated> {
    Some(PositionTriggersInvalidated {
        owner: a.address("owner")?,
        market: a.market("market")?,
        position_epoch: a.u64("position_epoch")?,
        group_id: crate::TriggerGroupId(a.u64("group_id")?),
        reason: TriggerInvalidation::from_code(a.opt("invalidation_reason")?.unwrap_or(0)),
    })
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::panic)]
    use super::*;
    use serde_json::{json, Value};

    fn kind_of(kind: &str, payload: &Value) -> Event {
        Event::from(raw_from_json(kind, payload))
    }

    fn is_malformed(e: &Event) -> bool {
        matches!(e, Event::Malformed(_))
    }

    // Payloads below are verbatim from devnet `/v1/history/account-events`
    // (2026-11-10), which serves the same attributes receipts and the feed carry.

    const MAKER: &str = "bdae2ddf5bde1e6a5be62bcd9e008106fca6dfd9";
    const TAKER: &str = "4f19b63a2067a0164c658858b981312aedb00c77";

    #[test]
    fn a_fill_decodes_both_sides() {
        let p = json!({"block_height": "10878715", "event_key": "10878715:4:0", "event_ordinal": "0", "execution_ordinal": "4", "fill_id": "376233", "maker_client_order_id": "1794152258902228", "maker_fee": "172", "maker_order_id": "3211366", "maker_owner": MAKER, "maker_side": "sell", "mark_price": "85678332", "market": "105", "oracle_price": "", "price": "85700000", "quantity": "1", "reason": "order", "taker_client_order_id": "0", "taker_fee": "429", "taker_order_id": "3211403", "taker_owner": TAKER});
        let Event::Fill(f) = kind_of("trade_executed", &p) else {
            panic!()
        };
        let (maker, taker): (Address, Address) = (MAKER.parse().unwrap(), TAKER.parse().unwrap());
        assert_eq!((f.market, f.price, f.quantity), (105, 85_700_000, 1));
        assert_eq!((f.maker_owner, f.maker_side), (maker, Side::Sell));
        assert_eq!((f.taker_owner, f.taker_side()), (taker, Side::Buy));
        assert_eq!((f.taker_fee, f.maker_order_id), (429, 3_211_366));
        assert_eq!(f.maker_client_order_id, Some(1_794_152_258_902_228));
        assert_eq!(f.taker_client_order_id, None, "\"0\" is the engine's none");
    }

    #[test]
    fn order_lifecycle() {
        // Retired kinds below the amend still decode from stored history.
        let placed = json!({"client_order_id": "1794152258902232", "market": "1", "order_id": "3211393", "owner": MAKER, "post_only": "true", "price": "74587000000", "quantity": "260", "reduce_only": "false", "side": "sell", "time_in_force": "gtc"});
        let Event::OrderPlaced(o) = kind_of("order_placed", &placed) else {
            panic!()
        };
        assert!(o.post_only && !o.reduce_only);
        assert_eq!((o.side, o.time_in_force), (Side::Sell, TimeInForce::Gtc));

        let cancelled = json!({"client_order_id": "1794152258902229", "filled_quantity": "1", "market": "1", "order_id": "3211376", "original_quantity": "260", "owner": MAKER, "reason": "user_requested", "remaining_quantity": "259"});
        let Event::OrderCancelled(c) = kind_of("order_cancelled", &cancelled) else {
            panic!()
        };
        assert_eq!(
            (c.remaining_quantity, &c.reason),
            (259, &CancelReason::UserRequested)
        );

        let amended = json!({"client_order_id": "1794152258902198", "filled_quantity": "0", "market": "1", "new_price": "74660000000", "new_quantity": "182", "old_price": "74693000000", "old_quantity": "182", "order_id": "3211222", "owner": MAKER, "queue_priority_reset": "true", "remaining_quantity": "182", "side": "sell"});
        let Event::OrderAmended(m) = kind_of("order_amended", &amended) else {
            panic!()
        };
        assert!(m.queue_priority_reset);
        assert_eq!(m.new_price, 74_660_000_000);

        let rejected =
            json!({"client_order_id": "", "code": "51", "market": "104", "owner": TAKER});
        assert_eq!(
            kind_of("order_rejected", &rejected),
            Event::OrderRejected(OrderRejected {
                owner: TAKER.parse().unwrap(),
                market: 104,
                client_order_id: None,
                error: EngineError::new(51, None),
            })
        );

        let slipped = json!({"client_order_id": "", "code": "50", "market": "104", "owner": TAKER});
        let Event::OrderRejected(r) = kind_of("order_rejected", &slipped) else {
            panic!()
        };
        assert_eq!(
            r.error,
            EngineError::Known(proof_trading_sdk::ErrorKind::SlippageExceeded),
            "a code 50 without a log is slippage"
        );

        let market = json!({"client_order_id": "0", "filled_quantity": "1", "limit_price": "", "market": "1", "order_id": "3211411", "owner": TAKER, "requested_quantity": "1", "side": "sell", "time_in_force": "ioc", "unfilled_reason": ""});
        let Event::MarketOrderProcessed(mo) = kind_of("market_order_processed", &market) else {
            panic!()
        };
        assert_eq!(mo.unfilled_reason, None);

        // An attribute the engine always writes is required, never a silent 0.
        let mut renamed = market.clone();
        renamed.as_object_mut().unwrap().remove("filled_quantity");
        assert!(is_malformed(&kind_of("market_order_processed", &renamed)));
    }

    // Attribute strings as the wire's `OrderPlacements` / `OrderCancellations`
    // Display writes them.
    #[test]
    fn list_events_read_every_entry() {
        let placed = json!({"owner": MAKER, "orders": r#"[{"outcome":"resting","market":"1","client_order_id":"4","order_id":"9","side":"buy","price":"100","quantity":"5","time_in_force":"gtc","post_only":"true","reduce_only":"false"},{"outcome":"executed","market":"1","client_order_id":"","order_id":"10","requested_quantity":"6","filled_quantity":"4","unfilled":"no_liquidity"},{"outcome":"executed","market":"1","client_order_id":"5","order_id":"11","requested_quantity":"2","filled_quantity":"2","unfilled":""},{"outcome":"rejected","market":"2","client_order_id":"","code":"35"}]"#});
        let Event::OrdersPlaced(p) = kind_of("orders_placed", &placed) else {
            panic!()
        };
        assert_eq!(p.owner, MAKER.parse::<Address>().unwrap());
        assert_eq!(
            p.orders,
            [
                OrderPlacement {
                    market: 1,
                    client_order_id: Some(4),
                    outcome: PlacementOutcome::Resting {
                        order_id: 9,
                        side: Side::Buy,
                        price: 100,
                        quantity: 5,
                        time_in_force: TimeInForce::Gtc,
                        post_only: true,
                        reduce_only: false,
                    },
                },
                OrderPlacement {
                    market: 1,
                    client_order_id: None,
                    outcome: PlacementOutcome::Executed {
                        order_id: 10,
                        requested_quantity: 6,
                        filled_quantity: 4,
                        unfilled: Some(UnfilledReason::Known(WireUnfilledReason::NoLiquidity)),
                    },
                },
                OrderPlacement {
                    market: 1,
                    client_order_id: Some(5),
                    outcome: PlacementOutcome::Executed {
                        order_id: 11,
                        requested_quantity: 2,
                        filled_quantity: 2,
                        unfilled: None,
                    },
                },
                OrderPlacement {
                    market: 2,
                    client_order_id: None,
                    outcome: PlacementOutcome::Rejected(EngineError::new(35, None)),
                },
            ]
        );

        let cancelled = json!({"owner": MAKER, "reason": "user_requested", "orders": r#"[{"outcome":"cancelled","order_id":"9","market":"1","client_order_id":"","original_quantity":"5","remaining_quantity":"3","filled_quantity":"2"},{"outcome":"refused","order_id":"10","code":"2"},{"outcome":"refused","client_order_id":"11","code":"60"}]"#});
        let Event::OrdersCancelled(c) = kind_of("orders_cancelled", &cancelled) else {
            panic!()
        };
        assert_eq!(c.reason, CancelReason::UserRequested);
        assert_eq!(
            c.orders,
            [
                OrderCancellation::Cancelled {
                    order_id: 9,
                    market: 1,
                    client_order_id: None,
                    original_quantity: 5,
                    remaining_quantity: 3,
                    filled_quantity: 2,
                },
                OrderCancellation::Refused {
                    target: CancelTarget::OrderId(10),
                    error: EngineError::new(2, None),
                },
                OrderCancellation::Refused {
                    target: CancelTarget::ClientOrderId(11),
                    error: EngineError::new(60, None),
                },
            ]
        );

        // The feed may carry the list as JSON rather than its text.
        let structured = json!({"owner": MAKER, "reason": "expired", "orders": [{"outcome":"cancelled","order_id":"9","market":"1","client_order_id":"7","original_quantity":"5","remaining_quantity":"5","filled_quantity":"0"}]});
        let Event::OrdersCancelled(c) = kind_of("orders_cancelled", &structured) else {
            panic!()
        };
        assert_eq!((c.reason, c.orders.len()), (CancelReason::Expired, 1));

        // A reason newer than this SDK is kept as written; the quantities still read.
        let newer = json!({"owner": MAKER, "orders": r#"[{"outcome":"executed","market":"1","client_order_id":"","order_id":"10","requested_quantity":"3","filled_quantity":"1","unfilled":"queue_full"}]"#});
        let Event::OrdersPlaced(p) = kind_of("orders_placed", &newer) else {
            panic!("an unknown unfilled reason must still read")
        };
        assert_eq!(
            p.orders[0].outcome,
            PlacementOutcome::Executed {
                order_id: 10,
                requested_quantity: 3,
                filled_quantity: 1,
                unfilled: Some(UnfilledReason::Other("queue_full".into())),
            }
        );

        for bad in [
            r#"[{"outcome":"resting","market":"1","client_order_id":""}]"#,
            r#"[{"outcome":"queued","market":"1","client_order_id":""}]"#,
            r#"[{"outcome":"executed","market":1,"client_order_id":"","order_id":"10","requested_quantity":"1","filled_quantity":"1","unfilled":""}]"#,
            r#"[{"outcome":"executed","market":"1","client_order_id":"","order_id":"10"}]"#,
            "not json",
        ] {
            let placed = json!({"owner": MAKER, "orders": bad});
            assert!(is_malformed(&kind_of("orders_placed", &placed)), "{bad}");
        }
    }

    #[test]
    fn positions_funding_deposits() {
        // A fill updates both accounts' positions in one receipt; the owner
        // tells them apart.
        let maker = json!({"entry_price": "86197870", "market": "105", "owner": MAKER, "realized_pnl": "0", "side": "sell", "size": "41"});
        let taker = json!({"entry_price": "85700000", "market": "105", "owner": TAKER, "realized_pnl": "0", "side": "buy", "size": "1"});
        let mine: Address = TAKER.parse().unwrap();
        let receipt = [
            kind_of("position_updated", &maker),
            kind_of("position_updated", &taker),
        ];
        let ours: Vec<_> = receipt
            .iter()
            .filter_map(|e| match e {
                Event::PositionUpdated(p) if p.owner == mine => Some((p.side, p.size)),
                _ => None,
            })
            .collect();
        assert_eq!(ours, [(Side::Buy, 1)]);
        let closed = json!({"market": "104", "owner": MAKER, "realized_pnl": "6300"});
        assert!(matches!(
            kind_of("position_closed", &closed),
            Event::PositionClosed(PositionClosed {
                realized_pnl: 6300,
                ..
            })
        ));
        let funding =
            json!({"market": "3", "owner": TAKER, "payment": "-144817", "phase": "system"});
        assert!(matches!(
            kind_of("funding_settled", &funding),
            Event::FundingSettled(FundingSettled {
                payment: -144_817,
                ..
            })
        ));
        let dep = json!({"amount": "10000000000", "new_balance": "10000000000", "owner": MAKER, "signer": TAKER});
        assert!(matches!(
            kind_of("deposited", &dep),
            Event::Deposited(Deposited {
                amount: 10_000_000_000,
                ..
            })
        ));
    }

    #[test]
    fn a_resolution_decodes_its_settlement_events() {
        let resolved = json!({"event_id": "33", "outcome": "no", "timestamp_ms": "1794152258902", "signer": ""});
        let Event::EventResolved(r) = kind_of("event_resolved", &resolved) else {
            panic!()
        };
        assert_eq!((r.event_id, r.outcome), (EventId(33), Outcome::No));

        let settled = json!({"event_id": "33", "market": "3300", "owner": MAKER, "side": "buy", "size": "272", "payoff_per_share": "0", "cash_delta": "-59296000"});
        let Event::PredictionSettled(p) = kind_of("prediction_settled", &settled) else {
            panic!()
        };
        assert_eq!(
            (p.side, p.size, p.cash_delta, p.fund_charged),
            (Side::Buy, 272, -59_296_000, 0)
        );

        let met = json!({"event_id": "33", "market": "3302", "owner": MAKER, "side": "sell", "size": "4", "entry_price": "74000000000", "settlement_price": "73000000000", "realized_pnl": "4000000", "converted_size": "0", "fallback_reason": "maintenance_margin"});
        let Event::ConditionMet(m) = kind_of("condition_met", &met) else {
            panic!()
        };
        assert_eq!(
            (m.realized_pnl, m.converted_size, m.fund_charged),
            (4_000_000, 0, 0)
        );
        assert_eq!(
            m.fallback_reason,
            Some(ConversionFallbackReason::Known(
                WireFallbackReason::MaintenanceMargin
            ))
        );

        let not_met =
            json!({"event_id": "33", "market": "3301", "owner": TAKER, "side": "buy", "size": "4"});
        assert!(matches!(
            kind_of("condition_not_met", &not_met),
            Event::ConditionNotMet(ConditionNotMet { size: 4, .. })
        ));

        let dropped = json!({"owner": MAKER, "market": "3302", "position_epoch": "7", "group_id": "2", "invalidation_reason": "3"});
        let Event::PositionTriggersInvalidated(t) =
            kind_of("position_triggers_invalidated", &dropped)
        else {
            panic!()
        };
        assert_eq!(t.reason, Some(TriggerInvalidation::EventResolution));

        for (code, reason) in [("0", None), ("9", Some(TriggerInvalidation::Other(9)))] {
            let dropped = json!({"owner": MAKER, "market": "3302", "position_epoch": "7", "group_id": "2", "invalidation_reason": code});
            let Event::PositionTriggersInvalidated(t) =
                kind_of("position_triggers_invalidated", &dropped)
            else {
                panic!()
            };
            assert_eq!(t.reason, reason, "code {code}");
        }
        let unstated =
            json!({"owner": MAKER, "market": "3302", "position_epoch": "7", "group_id": "2"});
        let Event::PositionTriggersInvalidated(t) =
            kind_of("position_triggers_invalidated", &unstated)
        else {
            panic!()
        };
        assert_eq!(t.reason, None, "an older event without the field");
    }

    #[test]
    fn settlement_events_carry_the_fund_charge() {
        let settled = json!({"event_id": "33", "market": "3300", "owner": MAKER, "side": "buy", "size": "272", "payoff_per_share": "0", "cash_delta": "-59296000", "fund_charged": "1296000"});
        let Event::PredictionSettled(p) = kind_of("prediction_settled", &settled) else {
            panic!()
        };
        assert_eq!((p.cash_delta, p.fund_charged), (-59_296_000, 1_296_000));

        let met = json!({"event_id": "33", "market": "3302", "owner": MAKER, "side": "buy", "size": "4", "entry_price": "74000000000", "settlement_price": "73000000000", "realized_pnl": "-4000000", "converted_size": "0", "fallback_reason": "", "fund_charged": "2520000"});
        let Event::ConditionMet(m) = kind_of("condition_met", &met) else {
            panic!()
        };
        assert_eq!((m.realized_pnl, m.fund_charged), (-4_000_000, 2_520_000));

        // Present but unreadable is a decode failure, never a silent 0.
        let bad = json!({"event_id": "33", "market": "3300", "owner": MAKER, "side": "buy", "size": "272", "payoff_per_share": "0", "cash_delta": "-59296000", "fund_charged": "-1"});
        assert!(is_malformed(&kind_of("prediction_settled", &bad)));
    }

    #[test]
    fn fallback_reasons_use_the_wire_spellings() {
        for s in [
            "maintenance_margin",
            "position_size_cap",
            "open_interest_cap",
            "cannot_price_or_margin",
            "insufficient_balance",
        ] {
            let r = ConversionFallbackReason::from(s);
            assert!(matches!(r, ConversionFallbackReason::Known(_)), "{s}");
            assert_eq!(r.to_string(), s);
        }
        assert_eq!(
            ConversionFallbackReason::from("new_reason"),
            ConversionFallbackReason::Other("new_reason".into())
        );
    }

    #[test]
    fn condition_met_reads_the_engine_defaults() {
        // The engine writes `None` as "" and older events omit `converted_size`.
        let met = json!({"event_id": "33", "market": "3302", "owner": MAKER, "side": "buy", "size": "4", "entry_price": "74000000000", "settlement_price": "75000000000", "realized_pnl": "4000000", "fallback_reason": ""});
        let Event::ConditionMet(m) = kind_of("condition_met", &met) else {
            panic!()
        };
        assert_eq!((m.converted_size, m.fallback_reason), (0, None));
    }

    #[test]
    fn unknown_kinds_are_other_and_bad_known_kinds_are_malformed() {
        let fees = json!({"maker_fee": "172", "maker_owner": MAKER, "market": "105", "taker_fee": "429", "taker_owner": TAKER});
        let Event::Other(raw) = kind_of("fees_collected", &fees) else {
            panic!()
        };
        assert_eq!(
            (raw.kind.as_str(), raw.attributes.len()),
            ("fees_collected", 5)
        );
        assert!(is_malformed(&kind_of(
            "trade_executed",
            &json!({"price": "x"})
        )));
        assert!(is_malformed(&kind_of("order_placed", &Value::Null)));
        // An optional attribute may be absent, but one that is there must parse.
        let fill = json!({"fill_id": "1", "market": "1", "price": "10", "quantity": "1", "maker_owner": MAKER, "taker_owner": TAKER, "maker_side": "buy", "maker_order_id": "2", "taker_order_id": "3", "taker_fee": "1.5"});
        assert!(is_malformed(&kind_of("trade_executed", &fill)));
    }

    #[test]
    fn orders_amended_decodes_amended_and_refused_entries() {
        let orders = serde_json::json!([
            {
                "outcome": "amended",
                "order_id": "10",
                "market": "1",
                "side": "buy",
                "old_price": "90",
                "new_price": "92",
                "old_quantity": "10",
                "new_quantity": "10",
                "remaining_quantity": "8",
                "filled_quantity": "2",
                "queue_priority_reset": "true",
                "client_order_id": "101"
            },
            {
                "outcome": "amended",
                "order_id": "11",
                "market": "2",
                "side": "sell",
                "old_price": "60",
                "new_price": "60",
                "old_quantity": "8",
                "new_quantity": "5",
                "remaining_quantity": "5",
                "filled_quantity": "0",
                "queue_priority_reset": "false",
                "client_order_id": ""
            },
            {
                "outcome": "refused",
                "order_id": "99",
                "code": "34"
            }
        ])
        .to_string();
        let ev = kind_of("orders_amended", &json!({"owner": MAKER, "orders": orders}));
        let Event::OrdersAmended(amended) = ev else {
            panic!("expected OrdersAmended, got {ev:?}");
        };
        assert_eq!(amended.owner, MAKER.parse().unwrap());
        assert_eq!(
            amended.orders,
            vec![
                OrderAmendment::Amended {
                    order_id: 10,
                    market: 1,
                    side: Side::Buy,
                    old_price: 90,
                    new_price: 92,
                    old_quantity: 10,
                    new_quantity: 10,
                    remaining_quantity: 8,
                    filled_quantity: 2,
                    queue_priority_reset: true,
                    client_order_id: Some(101),
                },
                OrderAmendment::Amended {
                    order_id: 11,
                    market: 2,
                    side: Side::Sell,
                    old_price: 60,
                    new_price: 60,
                    old_quantity: 8,
                    new_quantity: 5,
                    remaining_quantity: 5,
                    filled_quantity: 0,
                    queue_priority_reset: false,
                    client_order_id: None,
                },
                OrderAmendment::Refused {
                    order_id: 99,
                    error: EngineError::new(34, None),
                },
            ]
        );
        assert!(is_malformed(&kind_of(
            "orders_amended",
            &json!({"owner": MAKER, "orders": r#"[{"outcome":"bogus"}]"#})
        )));
    }
}
