//! The gateway's multiplexed WebSocket feed (`/ws`), feature `ws`.
//!
//! One socket carries every subscription. [`WsClient::connect`] returns a
//! cloneable [`WsClient`] handle for subscribing, plus a [`WsReceiver`] that
//! yields typed [`WsMessage`]s. A background task owns the socket. It sends an
//! app-level ping on an interval and reconnects (with backoff) when a pong is
//! missed or the socket drops, then re-sends every subscription, paced to the
//! gateway's message budget. After a reconnect it yields
//! [`WsMessage::Reconnected`]. Each order book then re-sends its full snapshot,
//! but account events missed while disconnected are not replayed.

use std::borrow::Cow;
use std::collections::{BTreeSet, HashMap, VecDeque};
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use futures_util::{SinkExt, Stream, StreamExt};
use proof_trading_sdk::gateway::TxHash;
use proof_trading_sdk::query::AccountInfo;
use proof_trading_sdk::query_v2::OracleReason;
use proof_trading_sdk::reads;
use proof_trading_sdk::types::{FundingRate, MarketId, Side};
use proof_trading_sdk::Signer;
use serde::de::value::Error as DeValueError;
use serde::de::IntoDeserializer;
use serde::{Deserialize, Deserializer};
use serde_json::json;
use tokio::sync::{mpsc, Notify};
use tokio::time::{sleep_until, Instant};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::{Error as WsError, Message};
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

use crate::account_event::AccountEvent;
use crate::address::Address;
use crate::error::{Error, Result};
use crate::event::{raw_from_json, Event};
use crate::info::{ClientConfig, Level, Orderbook};
use crate::nonce::now_ms;

type Socket = WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>;

/// Domain prefix of the gateway's account-stream auth message.
const ACCOUNT_AUTH_DOMAIN: &[u8] = b"ProofExchange-account-events-v1";

/// Subscriptions re-sent at once after a reconnect, then per second. The
/// gateway charges 4 tokens per subscribe against a 256 burst refilled at 64
/// per second, so this stays inside it with room for pings.
const RESUBSCRIBE_BURST: usize = 60;
const RESUBSCRIBE_PER_SECOND: usize = 15;

// -- configuration -------------------------------------------------------------

/// Signs `accountEvents` subscriptions. Gateways running with an API key (the
/// public devnet among them) refuse an unsigned account subscription.
///
/// [`crate::ExchangeClient::ws_config`] sets it for the client's account.
/// Build one yourself from any [`Signer`] and the network name.
#[derive(Clone)]
pub struct AccountAuth {
    signer: Arc<dyn Signer>,
    chain_id: [u8; 32],
}

impl AccountAuth {
    /// Sign for `network` (e.g. `exchange-devnet-1`).
    pub fn new(signer: Arc<dyn Signer>, network: &str) -> Self {
        Self {
            signer,
            chain_id: proof_trading_sdk::crypto::chain_id_from_string(network),
        }
    }

    /// The subscribe params proving control of `owner`, signed now:
    /// `domain || chain_id || owner_hex || after_id (i64 BE) || timestamp_ms (u64 BE)`.
    fn params(&self, owner: Address) -> Result<serde_json::Value> {
        let timestamp_ms = now_ms();
        let owner_hex = owner.to_string();
        let mut msg = Vec::with_capacity(ACCOUNT_AUTH_DOMAIN.len() + 32 + 40 + 16);
        msg.extend_from_slice(ACCOUNT_AUTH_DOMAIN);
        msg.extend_from_slice(&self.chain_id);
        msg.extend_from_slice(owner_hex.as_bytes());
        msg.extend_from_slice(&0_i64.to_be_bytes()); // after_id: no backfill
        msg.extend_from_slice(&timestamp_ms.to_be_bytes());
        let signature = self.signer.try_sign(&msg)?;
        Ok(json!({
            "public_key": hex(&self.signer.public_key()),
            "signature": hex(&signature),
            "timestamp_ms": timestamp_ms,
        }))
    }
}

impl std::fmt::Debug for AccountAuth {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AccountAuth")
            .field("public_key", &hex(&self.signer.public_key()))
            .finish_non_exhaustive()
    }
}

/// WebSocket feed settings. Build with [`crate::ExchangeClient::ws_config`],
/// [`WsConfig::for_gateway`] or [`WsConfig::new`], then the `with_*` setters.
#[derive(Clone)]
pub struct WsConfig {
    url: String,
    api_key: Option<String>,
    account_auth: Option<AccountAuth>,
    ping_interval: Duration,
    pong_timeout: Duration,
    /// `None`: the pong timeout.
    subscribe_timeout: Option<Duration>,
    reconnect: bool,
    max_backoff: Duration,
    buffer: usize,
}

impl WsConfig {
    /// Settings for the feed at `url` (e.g. `wss://api.dev.proof.trade/ws`)
    /// with defaults: ping every 5s, reconnect when nothing (no frame of any
    /// kind) arrives for 10s after a ping, backoff up to 10s, 4096-message
    /// buffer, no API key, no account auth. A dead socket is noticed within
    /// 15s.
    #[must_use]
    pub fn new(url: impl Into<String>) -> Self {
        Self {
            url: url.into(),
            api_key: None,
            account_auth: None,
            ping_interval: Duration::from_secs(5),
            pong_timeout: Duration::from_secs(10),
            subscribe_timeout: None,
            reconnect: true,
            max_backoff: Duration::from_secs(10),
            buffer: 4096,
        }
    }

    /// The `/ws` feed of `config`'s gateway (`https` becomes `wss`, `http`
    /// becomes `ws`), with its API key. A URL with another scheme is kept as
    /// is and fails at [`WsClient::connect`].
    #[must_use]
    pub fn for_gateway(config: &ClientConfig) -> Self {
        let base = config.gateway_url().trim_end_matches('/');
        let url = if let Some(rest) = base.strip_prefix("https://") {
            format!("wss://{rest}/ws")
        } else if let Some(rest) = base.strip_prefix("http://") {
            format!("ws://{rest}/ws")
        } else {
            format!("{base}/ws")
        };
        let mut ws = Self::new(url);
        ws.api_key = config.api_key().map(str::to_owned);
        ws
    }

    /// Sign `accountEvents` subscriptions; see [`AccountAuth`].
    #[must_use]
    pub fn with_account_auth(mut self, auth: AccountAuth) -> Self {
        self.account_auth = Some(auth);
        self
    }

    /// Sent as `X-Api-Key` on the handshake.
    #[must_use]
    pub fn with_api_key(mut self, key: impl Into<String>) -> Self {
        self.api_key = Some(key.into());
        self
    }

    /// App-level ping cadence.
    #[must_use]
    pub fn with_ping_interval(mut self, every: Duration) -> Self {
        self.ping_interval = every;
        self
    }

    /// Reconnect if no frame (a pong or anything else) arrives this long
    /// after a ping. Keep it at least two ping intervals. Also the subscribe
    /// timeout unless [`Self::with_subscribe_timeout`] sets one.
    #[must_use]
    pub fn with_pong_timeout(mut self, timeout: Duration) -> Self {
        self.pong_timeout = timeout;
        self
    }

    /// Reconnect and re-send if a subscribe goes this long without an ack,
    /// a refusal or data, counted from when it was sent or from the last
    /// answer to any request, whichever is later: the gateway answers
    /// subscribes one at a time, so a long queue that is still being worked
    /// through does not time out. Defaults to the pong timeout.
    #[must_use]
    pub fn with_subscribe_timeout(mut self, timeout: Duration) -> Self {
        self.subscribe_timeout = Some(timeout);
        self
    }

    /// Reconnect after a drop (default). With `false` the receiver ends on
    /// the first disconnect.
    #[must_use]
    pub fn with_reconnect(mut self, reconnect: bool) -> Self {
        self.reconnect = reconnect;
        self
    }

    /// Upper bound of the reconnect backoff, which starts at 250ms and
    /// doubles.
    #[must_use]
    pub fn with_max_backoff(mut self, max: Duration) -> Self {
        self.max_backoff = max;
        self
    }

    /// Messages buffered for a slow consumer. While the buffer is full the
    /// socket is not read (and no pings go out).
    #[must_use]
    pub fn with_buffer(mut self, messages: usize) -> Self {
        self.buffer = messages;
        self
    }

    #[must_use]
    pub fn url(&self) -> &str {
        &self.url
    }
}

impl std::fmt::Debug for WsConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("WsConfig")
            .field("url", &self.url)
            .field("api_key", &self.api_key.as_ref().map(|_| "[REDACTED]"))
            .field("account_auth", &self.account_auth)
            .field("ping_interval", &self.ping_interval)
            .field("pong_timeout", &self.pong_timeout)
            .field("subscribe_timeout", &self.subscribe_timeout)
            .field("reconnect", &self.reconnect)
            .finish_non_exhaustive()
    }
}

// -- public messages -----------------------------------------------------------

/// A feed channel.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
#[non_exhaustive]
pub enum Subscription {
    /// Aggregated book: a snapshot, then one update per changed level.
    Orderbook(MarketId),
    /// Public fills.
    Trades(MarketId),
    /// Public per-market state stream (oracle price and funding): a
    /// snapshot, then live oracle price and funding updates.
    Market(MarketId),
    /// An account's snapshot, then its live engine events (orders, fills,
    /// positions, funding). Needs [`WsConfig::with_account_auth`] on gateways
    /// that require auth, the public devnet among them.
    AccountEvents(Address),
}

/// Why a market's oracle price is unavailable on a block. A reason newer than
/// this SDK reads as [`Self::Other`] instead of failing the frame.
#[derive(Clone, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub enum OracleUnavailableReason {
    /// A reason the engine's wire names.
    Known(OracleReason),
    /// A reason this version does not name, as the engine wrote it.
    Other(String),
}

impl From<&str> for OracleUnavailableReason {
    fn from(s: &str) -> Self {
        let parsed: std::result::Result<OracleReason, DeValueError> =
            OracleReason::deserialize(s.into_deserializer());
        match parsed {
            Ok(OracleReason::Unknown) | Err(_) => Self::Other(s.to_owned()),
            Ok(known) => Self::Known(known),
        }
    }
}

impl std::fmt::Display for OracleUnavailableReason {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Known(r) => match serde_json::to_value(r) {
                Ok(serde_json::Value::String(s)) => f.write_str(&s),
                _ => write!(f, "{r:?}"),
            },
            Self::Other(s) => f.write_str(s),
        }
    }
}

/// Oracle price state reported on the `market` channel (in snapshots and live
/// `oraclePrice` frames).
#[derive(Clone, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub enum OraclePrice {
    /// The engine trades on `price` this block.
    Ok {
        /// Oracle price in micro-USDC (`1_000_000` = $1).
        price: u64,
        /// Source publish timestamp in milliseconds, when reported.
        publish_time_ms: Option<u64>,
    },
    /// No usable oracle price this block; price-dependent actions are refused.
    Unavailable {
        /// Engine reason (for example `ExpiredSource`, `SessionClosed`),
        /// when reported.
        reason: Option<OracleUnavailableReason>,
    },
}

/// Current funding state carried inside a [`MarketSnapshot`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct MarketFundingSnapshot {
    pub funding_rate_bps: Option<i64>,
    pub funding_rate: Option<FundingRate>,
    pub cumulative_funding: Option<i64>,
}

/// Initial per-market state at subscribe time on the `market` channel.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MarketSnapshot {
    pub market: MarketId,
    /// Block height the snapshot reflects. Live events at or below this height
    /// are dropped by [`WsClient`].
    pub height: u64,
    /// `None` for markets with no oracle price of their own (conditional or
    /// binary markets, priced off their underlying perp).
    pub oracle_price: Option<OraclePrice>,
    /// `None` before the market's first funding record.
    pub funding: Option<MarketFundingSnapshot>,
}

/// A live oracle price update (`type: "oraclePrice"`) on the `market` channel.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OraclePriceUpdate {
    pub market: MarketId,
    pub height: u64,
    pub block_time_ms: Option<u64>,
    pub oracle_price: OraclePrice,
}

/// A live funding update (`type: "funding"`) on the `market` channel.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct MarketFunding {
    pub market: MarketId,
    pub height: u64,
    pub block_time_ms: Option<u64>,
    pub funding_rate_bps: i64,
    pub funding_rate: Option<FundingRate>,
    pub cumulative_funding: i64,
    pub timestamp_ms: Option<u64>,
}

/// A public fill on the `trades` channel.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WsTrade {
    pub market: MarketId,
    pub fill_id: u64,
    /// The resting order's side; the taker traded the other way.
    pub maker_side: Side,
    pub price: u64,
    pub quantity: u64,
}

/// An account snapshot from the feed: the engine's [`AccountInfo`], which
/// derefs to it. (`AccountInfo` itself has no `Debug`; this prints the
/// headline fields.)
// TODO: derive `Debug` and `Clone` on `AccountInfo` (and `OrderbookSnapshot`,
// `LevelSummary`) in proof-wire (exchange `exchange-wire/src/query.rs`), then
// drop this wrapper for `AccountInfo` and make `WsMessage` `Clone`.
pub struct WsAccount(pub AccountInfo);

impl std::ops::Deref for WsAccount {
    type Target = AccountInfo;
    fn deref(&self) -> &AccountInfo {
        &self.0
    }
}

impl std::fmt::Debug for WsAccount {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AccountInfo")
            .field("balance", &self.balance)
            .field("equity", &self.equity)
            .field("margin_ratio_bps", &self.margin_ratio_bps)
            .field("positions", &self.positions.len())
            .finish_non_exhaustive()
    }
}

/// Something the feed delivered.
#[derive(Debug)]
#[non_exhaustive]
pub enum WsMessage {
    /// A market's full book. Replace local state with it.
    OrderbookSnapshot {
        market: MarketId,
        /// Block height the book reflects, when the gateway reports it.
        height: Option<u64>,
        /// Monotonic per-market sequence number, when the gateway reports it.
        seq: Option<u64>,
        book: Orderbook,
    },
    /// One level changed; [`Orderbook::apply`] it. A `quantity` of 0 removes
    /// the level.
    OrderbookUpdate {
        market: MarketId,
        /// Block height the update belongs to, when the gateway reports it.
        height: Option<u64>,
        /// Monotonic per-market sequence number, when the gateway reports it.
        seq: Option<u64>,
        /// True on the final delta of a block's diff batch.
        last: bool,
        side: Side,
        level: Level,
    },
    /// A sequence gap invalidated this market's book. Stop using it until
    /// the next [`WsMessage::OrderbookSnapshot`] for the market.
    OrderbookGap {
        market: MarketId,
        expected_seq: u64,
        received_seq: u64,
    },
    /// A public fill.
    Trade(WsTrade),
    /// A market's oracle price and funding state at subscribe time. Market
    /// events at or below its `height` are already in it, and the client drops
    /// any that follow it.
    MarketSnapshot(MarketSnapshot),
    /// A live oracle price update (`type: "oraclePrice"`).
    OraclePrice(OraclePriceUpdate),
    /// A live funding update (`type: "funding"`).
    MarketFunding(MarketFunding),
    /// An account's state at subscribe time. Account events at or below its
    /// `height` are already in it, and the client drops any that follow it.
    AccountSnapshot {
        owner: Address,
        /// The height it was read at, when the gateway reports it.
        height: Option<u64>,
        account: Box<WsAccount>,
    },
    /// A live account event.
    AccountEvent(AccountEvent),
    /// The gateway refused a subscription (named when known). Use
    /// [`WsClient::subscribe`] again to retry. If the refusal was for a
    /// gap recovery, the book remains invalid and the client reconnects
    /// when the recovery deadline passes. A `code`
    /// of 401 on [`Subscription::AccountEvents`] means it needs auth; 429 is
    /// the gateway's rate limit or subscription cap.
    Refused {
        subscription: Option<Subscription>,
        code: Option<u16>,
        message: String,
    },
    /// The socket dropped and was re-opened, and every subscription was
    /// re-sent. Books will re-snapshot. Account events from the gap are
    /// not replayed; reconcile through `InfoClient` if they matter.
    Reconnected,
    /// The socket dropped, or a reconnect attempt failed. With `reconnect` on,
    /// another attempt follows after the backoff, except after a 401
    /// at the handshake, which ends the feed.
    Disconnected { reason: String },
    /// A frame this client could not read, and the subscription it belongs
    /// to when that much was readable. The connection carries on;
    /// [`WsClient::subscribe`] to it again for a fresh snapshot.
    Malformed {
        subscription: Option<Subscription>,
        reason: String,
    },
}

impl WsMessage {
    /// Read one text frame as the feed would deliver it. `None` for control
    /// frames (pong, subscribe acks) and channels this client does not know.
    /// A refusal read here has no `subscription`: only the live feed knows
    /// which request it answers.
    ///
    /// For tests and replays: [`WsClient`] already does this for every frame.
    #[must_use]
    pub fn parse(frame: &str) -> Option<Self> {
        match parse(frame) {
            Parsed::Message(m) => Some(*m),
            Parsed::Refused { code, message, .. } => Some(Self::Refused {
                subscription: None,
                code,
                message,
            }),
            Parsed::Ack(_) | Parsed::Pong | Parsed::Ignore => None,
        }
    }
}

// -- client / receiver ---------------------------------------------------------------

enum Command {
    Subscribe(Subscription),
    Unsubscribe(Subscription),
    Close,
}

/// Handle to the feed. Cheap to clone. Dropping every handle closes the feed.
#[derive(Clone, Debug)]
pub struct WsClient {
    commands: mpsc::UnboundedSender<Command>,
    /// Wakes the task wherever it waits (a full buffer, a reconnect).
    close: Arc<Notify>,
}

/// The stream of [`WsMessage`]s. Ends (`None`) after [`WsClient::close`],
/// when every [`WsClient`] is dropped, or on a disconnect with `reconnect`
/// off.
#[derive(Debug)]
pub struct WsReceiver {
    messages: mpsc::Receiver<WsMessage>,
}

impl WsReceiver {
    /// The next message.
    pub async fn recv(&mut self) -> Option<WsMessage> {
        self.messages.recv().await
    }
}

impl Stream for WsReceiver {
    type Item = WsMessage;
    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<WsMessage>> {
        self.messages.poll_recv(cx)
    }
}

impl WsClient {
    /// Open the feed. The first connection is made before this returns, so a
    /// bad URL or an unreachable gateway is an error here and not a silent retry.
    ///
    /// Spawns the connection task with `tokio::spawn`, so it must be called
    /// inside a tokio runtime. The task ends when the feed closes.
    ///
    /// # Errors
    ///
    /// [`Error::Config`] for a bad URL or API key, [`Error::Http`] if the
    /// gateway answers the handshake with an HTTP error status, and
    /// [`Error::WsConnect`] if it fails otherwise or times out.
    pub async fn connect(config: WsConfig) -> Result<(Self, WsReceiver)> {
        let socket = open(&config).await?;
        let (commands, command_rx) = mpsc::unbounded_channel();
        let (message_tx, messages) = mpsc::channel(config.buffer.max(1));
        let close = Arc::new(Notify::new());
        let task = Task {
            config,
            commands: command_rx,
            out: message_tx,
            close: Arc::clone(&close),
            subscriptions: BTreeSet::new(),
            next_id: 1,
        };
        tokio::spawn(task.run(socket));
        Ok((Self { commands, close }, WsReceiver { messages }))
    }

    /// Subscribe; kept across reconnects. Subscribing again to one already
    /// held re-sends the request, and the gateway answers with a fresh
    /// snapshot: use it to resync a book or retry a refusal.
    ///
    /// # Errors
    ///
    /// [`Error::Closed`] once the feed has ended.
    pub fn subscribe(&self, subscription: Subscription) -> Result<()> {
        self.send(Command::Subscribe(subscription))
    }

    /// Unsubscribe. Idempotent.
    ///
    /// # Errors
    ///
    /// [`Error::Closed`] once the feed has ended.
    pub fn unsubscribe(&self, subscription: Subscription) -> Result<()> {
        self.send(Command::Unsubscribe(subscription))
    }

    /// Close the socket and end the receiver, even while the task is waiting
    /// on a full buffer or a reconnect.
    pub fn close(&self) {
        let _ = self.commands.send(Command::Close);
        self.close.notify_one();
    }

    fn send(&self, command: Command) -> Result<()> {
        self.commands.send(command).map_err(|_| Error::Closed)
    }
}

// -- connection task -------------------------------------------------------------

async fn open(config: &WsConfig) -> Result<Socket> {
    let mut request = config
        .url
        .as_str()
        .into_client_request()
        .map_err(|e| Error::Config(format!("ws url: {e}")))?;
    if let Some(key) = &config.api_key {
        let mut value = HeaderValue::from_str(key)
            .map_err(|_| Error::Config("api key is not a valid header value".into()))?;
        value.set_sensitive(true);
        request.headers_mut().insert("X-Api-Key", value);
    }
    let connect = tokio_tungstenite::connect_async(request);
    match tokio::time::timeout(Duration::from_secs(10), connect).await {
        Ok(Ok((socket, _))) => Ok(socket),
        Ok(Err(WsError::Http(response))) => Err(Error::Http {
            status: response.status().as_u16(),
            body: String::from_utf8_lossy(response.body().as_deref().unwrap_or_default()).into(),
        }),
        Ok(Err(e)) => Err(Error::WsConnect(e.to_string())),
        Err(_) => Err(Error::WsConnect("timed out".into())),
    }
}

/// Why a session ended.
enum End {
    /// Closed by the caller, or nobody is listening any more.
    Closed,
    /// The connection failed; reconnect if configured.
    Dropped(String),
}

/// The connection task: owns the socket and every piece of feed state.
struct Task {
    config: WsConfig,
    commands: mpsc::UnboundedReceiver<Command>,
    out: mpsc::Sender<WsMessage>,
    close: Arc<Notify>,
    subscriptions: BTreeSet<Subscription>,
    next_id: u64,
}

impl Task {
    async fn run(mut self, first: Socket) {
        let mut socket = first;
        loop {
            let end = self.session(&mut socket).await;
            let _ = socket.close(None).await;
            let End::Dropped(reason) = end else { return };
            if !self.deliver(WsMessage::Disconnected { reason }).await || !self.config.reconnect {
                return;
            }
            let Some(next) = self.reconnect().await else {
                return;
            };
            socket = next;
            if !self.deliver(WsMessage::Reconnected).await {
                return;
            }
        }
    }

    /// Re-open the socket with doubling backoff, reporting each failed
    /// attempt. `None` when the feed was closed meanwhile.
    async fn reconnect(&mut self) -> Option<Socket> {
        let mut backoff = Duration::from_millis(250);
        loop {
            let deadline = Instant::now() + backoff;
            loop {
                tokio::select! {
                    () = sleep_until(deadline) => break,
                    () = self.close.notified() => return None,
                    cmd = self.commands.recv() => match cmd {
                        None | Some(Command::Close) => return None,
                        Some(Command::Subscribe(s)) => { self.subscriptions.insert(s); }
                        Some(Command::Unsubscribe(s)) => { self.subscriptions.remove(&s); }
                    },
                }
            }
            let opened = tokio::select! {
                () = self.close.notified() => return None,
                opened = open(&self.config) => opened,
            };
            match opened {
                Ok(socket) => return Some(socket),
                // Retrying cannot change an auth refusal: end the feed.
                Err(e @ Error::Http { status: 401, .. }) => {
                    let reason = format!("reconnect refused, not retrying: {e}");
                    let _ = self.deliver(WsMessage::Disconnected { reason }).await;
                    return None;
                }
                Err(e) => {
                    let reason = format!("reconnect failed: {e}");
                    if !self.deliver(WsMessage::Disconnected { reason }).await {
                        return None;
                    }
                }
            }
            backoff = (backoff * 2).min(self.config.max_backoff);
        }
    }

    /// Hand a message to the receiver. `false` when the feed is closed or
    /// nobody is listening.
    async fn deliver(&self, message: WsMessage) -> bool {
        tokio::select! {
            biased;
            () = self.close.notified() => false,
            sent = self.out.send(message) => sent.is_ok(),
        }
    }

    async fn session(&mut self, ws: &mut Socket) -> End {
        // Requests awaiting an ack or a refusal, so a refusal can name its
        // subscription. Cleared per session: ids from a dead socket never
        // answer.
        let mut requests: HashMap<u64, Request> = HashMap::new();
        // Each account's latest snapshot height: events at or below it are
        // already in the snapshot.
        let mut snapshot_heights: HashMap<Address, u64> = HashMap::new();
        // Each market's latest market snapshot height: oracle/funding events at
        // or below it are already in the snapshot.
        let mut market_snapshot_heights: HashMap<MarketId, u64> = HashMap::new();
        // Last delivered orderbook `seq` per market, and markets currently
        // awaiting a fresh snapshot after a sequence gap.
        let mut book_seq: HashMap<MarketId, Option<u64>> = HashMap::new();
        let mut resyncing_books: HashMap<MarketId, BookRecovery> = HashMap::new();
        // Held subscriptions still to re-send, paced to the gateway's budget.
        let mut resend: VecDeque<Subscription> = self.subscriptions.iter().copied().collect();
        let mut allowance = RESUBSCRIBE_BURST;
        let mut refill = Instant::now() + Duration::from_secs(1);
        let mut next_ping = Instant::now() + self.config.ping_interval;
        let mut pong_deadline: Option<Instant> = None;
        // The last ack, refusal or data that answered a request. The gateway
        // answers subscribes in order, so an answer to one means it is still
        // working through the rest.
        let mut last_answer: Option<Instant> = None;
        let subscribe_timeout = self
            .config
            .subscribe_timeout
            .unwrap_or(self.config.pong_timeout);
        loop {
            let recovery = resyncing_books
                .iter()
                .min_by_key(|(_, recovery)| recovery.deadline)
                .map(|(&market, recovery)| (market, recovery.deadline));
            if let Some((market, _)) = recovery.filter(|&(_, deadline)| Instant::now() >= deadline)
            {
                return End::Dropped(format!("orderbook snapshot timeout for market {market}"));
            }
            while allowance > 0 {
                let Some(s) = resend.pop_front() else { break };
                allowance -= 1;
                if let Err(e) = self.request(ws, s, true, &mut requests).await {
                    return e;
                }
            }
            let unanswered = requests
                .values()
                .filter(|r| r.subscribe)
                .map(|r| last_answer.map_or(r.sent, |a| a.max(r.sent)) + subscribe_timeout)
                .min();
            // Biased: commands, then queued frames, then timers, so a backlog
            // drains before a deadline can fire on it.
            tokio::select! {
                biased;
                cmd = self.commands.recv() => match cmd {
                    None | Some(Command::Close) => return End::Closed,
                    Some(Command::Subscribe(s)) => {
                        self.subscriptions.insert(s);
                        resend.retain(|&r| r != s);
                        if let Err(e) = self.request(ws, s, true, &mut requests).await {
                            return e;
                        }
                    }
                    Some(Command::Unsubscribe(s)) => {
                        resend.retain(|&r| r != s);
                        match s {
                            Subscription::Orderbook(market) => {
                                book_seq.remove(&market);
                                resyncing_books.remove(&market);
                            }
                            Subscription::Market(market) => {
                                market_snapshot_heights.remove(&market);
                            }
                            Subscription::AccountEvents(owner) => {
                                snapshot_heights.remove(&owner);
                            }
                            Subscription::Trades(_) => {}
                        }
                        if self.subscriptions.remove(&s) {
                            if let Err(e) = self.request(ws, s, false, &mut requests).await {
                                return e;
                            }
                        }
                    }
                },
                frame = ws.next() => {
                    // Any frame proves the socket is alive.
                    if let Some(Ok(_)) = &frame {
                        pong_deadline = None;
                    }
                    match frame {
                        Some(Ok(Message::Text(text))) => {
                            let message = match parse(text.as_str()) {
                                Parsed::Message(m) => *m,
                                Parsed::Refused { id, code, message } => {
                                    let request = id.and_then(|id| requests.remove(&id));
                                    if request.is_some() {
                                        last_answer = Some(Instant::now());
                                    }
                                    if let Some(Request { subscription, subscribe: true, .. }) = request.filter(|r| {
                                        // A refused repeat subscribe can leave the old feed running.
                                        !matches!(r.subscription,
                                            Subscription::Orderbook(market) if resyncing_books.contains_key(&market))
                                    }) {
                                        self.subscriptions.remove(&subscription);
                                        match subscription {
                                            Subscription::Orderbook(market) => {
                                                book_seq.remove(&market);
                                            }
                                            Subscription::Market(market) => {
                                                market_snapshot_heights.remove(&market);
                                            }
                                            Subscription::AccountEvents(owner) => {
                                                snapshot_heights.remove(&owner);
                                            }
                                            Subscription::Trades(_) => {}
                                        }
                                    }
                                    WsMessage::Refused {
                                        subscription: request.map(|r| r.subscription),
                                        code,
                                        message,
                                    }
                                }
                                Parsed::Ack(id) => {
                                    if id.and_then(|id| requests.remove(&id)).is_some() {
                                        last_answer = Some(Instant::now());
                                    }
                                    continue;
                                }
                                Parsed::Pong | Parsed::Ignore => continue,
                            };
                            if let WsMessage::OrderbookSnapshot { market, seq, .. } = &message {
                                if !self.subscriptions.contains(&Subscription::Orderbook(*market))
                                    || resyncing_books.get(market).is_some_and(|recovery| {
                                        !seq.is_some_and(|seq| seq >= recovery.min_seq)
                                    })
                                {
                                    continue;
                                }
                            }
                            // Data for a subscription answers its subscribe as well as an ack.
                            if let Some(s) = answered(&message) {
                                let before = requests.len();
                                requests.retain(|_, r| !(r.subscribe && r.subscription == s));
                                if requests.len() < before {
                                    last_answer = Some(Instant::now());
                                }
                            }
                            match &message {
                                WsMessage::AccountSnapshot { owner, height: Some(h), .. } => {
                                    snapshot_heights.insert(*owner, *h);
                                }
                                WsMessage::AccountEvent(e)
                                    if snapshot_heights.get(&e.owner).is_some_and(|&h| e.height <= h) =>
                                {
                                    continue;
                                }
                                WsMessage::MarketSnapshot(s) => {
                                    market_snapshot_heights.insert(s.market, s.height);
                                }
                                WsMessage::OraclePrice(e)
                                    if market_snapshot_heights
                                        .get(&e.market)
                                        .is_some_and(|&h| e.height <= h) =>
                                {
                                    continue;
                                }
                                WsMessage::MarketFunding(e)
                                    if market_snapshot_heights
                                        .get(&e.market)
                                        .is_some_and(|&h| e.height <= h) =>
                                {
                                    continue;
                                }
                                WsMessage::OrderbookSnapshot { market, seq, .. } => {
                                    resyncing_books.remove(market);
                                    book_seq.insert(*market, *seq);
                                }
                                WsMessage::OrderbookUpdate { market, seq, .. } => {
                                    let market = *market;
                                    let Some(&previous) = book_seq.get(&market) else {
                                        continue;
                                    };
                                    if resyncing_books.contains_key(&market) {
                                        continue;
                                    }
                                    if let Some(got) = *seq {
                                        if let Some(prev) = previous {
                                            if got <= prev {
                                                continue;
                                            }
                                            let expected = prev + 1; // got > prev
                                            if got != expected {
                                                let sub = Subscription::Orderbook(market);
                                                resyncing_books.insert(market, BookRecovery {
                                                    deadline: Instant::now() + subscribe_timeout,
                                                    min_seq: got,
                                                });
                                                if !self.deliver(WsMessage::OrderbookGap {
                                                    market, expected_seq: expected, received_seq: got,
                                                }).await {
                                                    return End::Closed;
                                                }
                                                resend.retain(|&r| r != sub);
                                                if let Err(e) = self.request(ws, sub, true, &mut requests).await {
                                                    return e;
                                                }
                                                continue;
                                            }
                                        }
                                        book_seq.insert(market, Some(got));
                                    }
                                }
                                _ => {}
                            }
                            if !self.deliver(message).await {
                                return End::Closed;
                            }
                        }
                        Some(Ok(Message::Close(frame))) => {
                            return End::Dropped(frame.map_or_else(|| "closed by gateway".into(), |f| f.reason.to_string()));
                        }
                        Some(Ok(_)) => {} // binary / protocol ping-pong: tungstenite answers pings itself
                        Some(Err(e)) => return End::Dropped(e.to_string()),
                        None => return End::Dropped("socket ended".into()),
                    }
                },
                () = sleep_until(refill), if !resend.is_empty() => {
                    allowance = RESUBSCRIBE_PER_SECOND;
                    refill = Instant::now() + Duration::from_secs(1);
                },
                () = sleep_until(next_ping) => {
                    let ping = json!({ "method": "ping", "id": take_id(&mut self.next_id) }).to_string();
                    if let Err(e) = ws.send(Message::Text(ping.into())).await {
                        return End::Dropped(e.to_string());
                    }
                    next_ping = Instant::now() + self.config.ping_interval;
                    pong_deadline.get_or_insert(Instant::now() + self.config.pong_timeout);
                },
                () = sleep_until(pong_deadline.unwrap_or(next_ping)), if pong_deadline.is_some() => {
                    return End::Dropped("pong timeout".into());
                },
                // A subscribe nobody answered would leave the feed silently empty.
                () = sleep_until(unanswered.unwrap_or(next_ping)), if unanswered.is_some() => {
                    return End::Dropped("subscribe unanswered".into());
                },
                // An ack confirms the request, not delivery of a usable book.
                () = sleep_until(recovery.map_or(next_ping, |(_, deadline)| deadline)), if recovery.is_some() => {}
            }
        }
    }

    /// Send one subscribe or unsubscribe. A subscribe whose signing fails is
    /// reported as [`WsMessage::Refused`] and dropped, never sent unsigned.
    async fn request(
        &mut self,
        ws: &mut Socket,
        subscription: Subscription,
        subscribe: bool,
        requests: &mut HashMap<u64, Request>,
    ) -> Result<(), End> {
        let mut params = match subscription {
            Subscription::Orderbook(market) => json!({ "channel": "orderbook", "market": market }),
            Subscription::Trades(market) => json!({ "channel": "trades", "market": market }),
            Subscription::Market(market) => json!({ "channel": "market", "market": market }),
            Subscription::AccountEvents(owner) => {
                json!({ "channel": "accountEvents", "owner": owner.to_string() })
            }
        };
        if let (true, Subscription::AccountEvents(owner), Some(auth)) =
            (subscribe, subscription, &self.config.account_auth)
        {
            match auth.params(owner) {
                Ok(serde_json::Value::Object(signed)) => {
                    if let Some(p) = params.as_object_mut() {
                        p.extend(signed);
                    }
                }
                Ok(_) => {}
                Err(e) => {
                    self.subscriptions.remove(&subscription);
                    let refused = WsMessage::Refused {
                        subscription: Some(subscription),
                        code: None,
                        message: format!("signing the subscription failed: {e}"),
                    };
                    return if self.deliver(refused).await {
                        Ok(())
                    } else {
                        Err(End::Closed)
                    };
                }
            }
        }
        let method = if subscribe {
            "subscribe"
        } else {
            "unsubscribe"
        };
        let id = take_id(&mut self.next_id);
        let frame = json!({ "method": method, "id": id, "params": params }).to_string();
        requests.insert(
            id,
            Request {
                subscription,
                subscribe,
                sent: Instant::now(),
            },
        );
        ws.send(Message::Text(frame.into()))
            .await
            .map_err(|e| End::Dropped(e.to_string()))
    }
}

/// A subscribe or unsubscribe awaiting its ack or refusal.
#[derive(Clone, Copy)]
struct Request {
    subscription: Subscription,
    subscribe: bool,
    sent: Instant,
}

struct BookRecovery {
    deadline: Instant,
    min_seq: u64,
}

/// The subscription a data frame belongs to.
fn answered(message: &WsMessage) -> Option<Subscription> {
    match message {
        WsMessage::OrderbookSnapshot { market, .. } => Some(Subscription::Orderbook(*market)),
        WsMessage::Trade(t) => Some(Subscription::Trades(t.market)),
        WsMessage::MarketSnapshot(s) => Some(Subscription::Market(s.market)),
        WsMessage::OraclePrice(e) => Some(Subscription::Market(e.market)),
        WsMessage::MarketFunding(e) => Some(Subscription::Market(e.market)),
        WsMessage::AccountSnapshot { owner, .. } => Some(Subscription::AccountEvents(*owner)),
        WsMessage::AccountEvent(e) => Some(Subscription::AccountEvents(e.owner)),
        _ => None,
    }
}

fn take_id(next: &mut u64) -> u64 {
    let id = *next;
    *next = next.wrapping_add(1);
    id
}

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    bytes
        .iter()
        .fold(String::with_capacity(bytes.len() * 2), |mut s, b| {
            let _ = write!(s, "{b:02x}");
            s
        })
}

// -- frame parsing ---------------------------------------------------------------

impl Parsed {
    fn message(m: WsMessage) -> Self {
        Self::Message(Box::new(m))
    }
}

enum Parsed {
    Message(Box<WsMessage>),
    /// A refusal, by request id; the session names the subscription.
    Refused {
        id: Option<u64>,
        code: Option<u16>,
        message: String,
    },
    /// A subscribe or unsubscribe ack, by request id.
    Ack(Option<u64>),
    Pong,
    Ignore,
}

/// Every field any frame carries. Strings borrow from the frame when they can.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Raw<'a> {
    #[serde(borrow, rename = "type")]
    kind: Option<Cow<'a, str>>,
    #[serde(borrow)]
    channel: Option<Cow<'a, str>>,
    id: Option<u64>,
    #[serde(default, deserialize_with = "opt_u64")]
    market: Option<u64>,
    #[serde(borrow)]
    side: Option<Cow<'a, str>>,
    #[serde(default, deserialize_with = "opt_u64")]
    price: Option<u64>,
    #[serde(default, deserialize_with = "opt_u64")]
    total_quantity: Option<u64>,
    #[serde(default, deserialize_with = "opt_u64")]
    order_count: Option<u64>,
    bids: Option<Vec<RawLevel>>,
    asks: Option<Vec<RawLevel>>,
    #[serde(default, deserialize_with = "opt_u64")]
    fill_id: Option<u64>,
    #[serde(borrow)]
    maker_side: Option<Cow<'a, str>>,
    #[serde(default, deserialize_with = "opt_u64")]
    quantity: Option<u64>,
    #[serde(borrow)]
    owner: Option<Cow<'a, str>>,
    #[serde(borrow)]
    event_type: Option<Cow<'a, str>>,
    #[serde(default, deserialize_with = "opt_u64")]
    height: Option<u64>,
    #[serde(default, deserialize_with = "opt_u64")]
    seq: Option<u64>,
    #[serde(default)]
    last: Option<bool>,
    #[serde(default, deserialize_with = "opt_u64")]
    block_time_ms: Option<u64>,
    #[serde(borrow)]
    oracle_price: Option<RawOraclePrice<'a>>,
    funding: Option<RawMarketFunding>,
    #[serde(default, deserialize_with = "opt_u64")]
    publish_time_ms: Option<u64>,
    #[serde(borrow)]
    status: Option<Cow<'a, str>>,
    #[serde(borrow)]
    reason: Option<Cow<'a, str>>,
    #[serde(default, deserialize_with = "opt_i64")]
    funding_rate_bps: Option<i64>,
    #[serde(default, deserialize_with = "opt_i64")]
    funding_rate: Option<i64>,
    #[serde(default, deserialize_with = "opt_i64")]
    cumulative_funding: Option<i64>,
    #[serde(default, deserialize_with = "opt_u64")]
    timestamp_ms: Option<u64>,
    tx_hash: Option<String>,
    #[serde(default, deserialize_with = "opt_u64")]
    tx_index: Option<u64>,
    #[serde(default, deserialize_with = "opt_u64")]
    event_index: Option<u64>,
    payload: Option<serde_json::Value>,
    account: Option<RawAccount>,
    code: Option<u16>,
    #[serde(borrow)]
    error: Option<Cow<'a, str>>,
}

/// `[price, totalQuantity, orderCount]`.
struct RawLevel(Level);

impl<'de> Deserialize<'de> for RawLevel {
    fn deserialize<D: Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        let (price, quantity, order_count) = <(u64, u64, u32)>::deserialize(d)?;
        Ok(Self(Level {
            price,
            quantity,
            order_count,
        }))
    }
}

/// The account snapshot's `{"data": "<base64 msgpack AccountInfo>"}`.
#[derive(Deserialize)]
struct RawAccount {
    data: String,
}

/// Nested `oraclePrice` object inside a `market` snapshot.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawOraclePrice<'a> {
    #[serde(borrow)]
    status: Option<Cow<'a, str>>,
    #[serde(default, deserialize_with = "opt_u64")]
    price: Option<u64>,
    #[serde(default, deserialize_with = "opt_u64")]
    publish_time_ms: Option<u64>,
    #[serde(borrow)]
    reason: Option<Cow<'a, str>>,
}

/// Nested `funding` object inside a `market` snapshot.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawMarketFunding {
    #[serde(default, deserialize_with = "opt_i64")]
    funding_rate_bps: Option<i64>,
    #[serde(default, deserialize_with = "opt_i64")]
    funding_rate: Option<i64>,
    #[serde(default, deserialize_with = "opt_i64")]
    cumulative_funding: Option<i64>,
}

fn opt_u64<'de, D: Deserializer<'de>>(d: D) -> std::result::Result<Option<u64>, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum N<'a> {
        U(u64),
        #[serde(borrow)]
        S(Cow<'a, str>),
    }
    match Option::<N>::deserialize(d)? {
        None => Ok(None),
        Some(N::U(n)) => Ok(Some(n)),
        Some(N::S(s)) if s.is_empty() => Ok(None),
        Some(N::S(s)) => s.parse().map(Some).map_err(serde::de::Error::custom),
    }
}

fn opt_i64<'de, D: Deserializer<'de>>(d: D) -> std::result::Result<Option<i64>, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum N<'a> {
        I(i64),
        #[serde(borrow)]
        S(Cow<'a, str>),
    }
    match Option::<N>::deserialize(d)? {
        None => Ok(None),
        Some(N::I(n)) => Ok(Some(n)),
        Some(N::S(s)) if s.is_empty() => Ok(None),
        Some(N::S(s)) => s.parse().map(Some).map_err(serde::de::Error::custom),
    }
}

fn parse_oracle_price(
    status: Option<&str>,
    price: Option<u64>,
    publish_time_ms: Option<u64>,
    reason: Option<Cow<'_, str>>,
) -> std::result::Result<OraclePrice, &'static str> {
    match status {
        Some("ok") => match price {
            Some(price) => Ok(OraclePrice::Ok {
                price,
                publish_time_ms,
            }),
            None => Err("oraclePrice with status ok missing price"),
        },
        Some("unavailable") => Ok(OraclePrice::Unavailable {
            reason: reason.as_deref().map(OracleUnavailableReason::from),
        }),
        Some(_) => Err("oraclePrice has unknown status"),
        None => Err("oraclePrice missing status"),
    }
}

fn side(s: Option<&str>) -> Option<Side> {
    match s? {
        // The gateway's orderbook frames say bid/ask; trades say buy/sell.
        "bid" | "buy" | "Buy" => Some(Side::Buy),
        "ask" | "sell" | "Sell" => Some(Side::Sell),
        _ => None,
    }
}

fn malformed(subscription: Option<Subscription>, reason: impl Into<String>) -> Parsed {
    Parsed::message(WsMessage::Malformed {
        subscription,
        reason: reason.into(),
    })
}

fn parse(text: &str) -> Parsed {
    let raw: Raw = match serde_json::from_str(text) {
        Ok(raw) => raw,
        Err(e) => return malformed(None, e.to_string()),
    };
    match raw.kind.as_deref() {
        Some("pong") => Parsed::Pong,
        Some("subscribed" | "unsubscribed") => Parsed::Ack(raw.id),
        Some("error") => Parsed::Refused {
            id: raw.id,
            code: raw.code,
            message: raw.error.map(Cow::into_owned).unwrap_or_default(),
        },
        _ => match raw.channel.as_deref() {
            Some("orderbook") => orderbook(raw),
            Some("trades") => trade(&raw),
            Some("market") => market_event(raw),
            Some("accountEvents") => account(raw),
            _ => Parsed::Ignore,
        },
    }
}

fn market(raw: &Raw<'_>) -> Option<MarketId> {
    raw.market.and_then(|m| MarketId::try_from(m).ok())
}

fn orderbook(raw: Raw<'_>) -> Parsed {
    let Some(market) = market(&raw) else {
        return malformed(None, "orderbook frame without a market");
    };
    let this = Some(Subscription::Orderbook(market));
    match raw.kind.as_deref() {
        Some("snapshot") => {
            if raw.seq.is_some() && (raw.bids.is_none() || raw.asks.is_none()) {
                return malformed(this, "sequenced orderbook snapshot missing bids or asks");
            }
            let levels =
                |v: Option<Vec<RawLevel>>| v.unwrap_or_default().into_iter().map(|l| l.0).collect();
            Parsed::message(WsMessage::OrderbookSnapshot {
                market,
                height: raw.height,
                seq: raw.seq,
                book: Orderbook {
                    bids: levels(raw.bids),
                    asks: levels(raw.asks),
                },
            })
        }
        Some("update") => match (
            side(raw.side.as_deref()),
            raw.price,
            raw.total_quantity,
            raw.order_count.and_then(|c| u32::try_from(c).ok()),
        ) {
            (Some(side), Some(price), Some(quantity), Some(order_count)) => {
                Parsed::message(WsMessage::OrderbookUpdate {
                    market,
                    height: raw.height,
                    seq: raw.seq,
                    last: raw.last.unwrap_or(false),
                    side,
                    level: Level {
                        price,
                        quantity,
                        order_count,
                    },
                })
            }
            _ => malformed(
                this,
                "orderbook update missing side/price/totalQuantity/orderCount",
            ),
        },
        _ => Parsed::Ignore,
    }
}

fn trade(raw: &Raw<'_>) -> Parsed {
    match (
        market(raw),
        raw.fill_id,
        side(raw.maker_side.as_deref()),
        raw.price,
        raw.quantity,
    ) {
        (Some(market), Some(fill_id), Some(maker_side), Some(price), Some(quantity)) => {
            Parsed::message(WsMessage::Trade(WsTrade {
                market,
                fill_id,
                maker_side,
                price,
                quantity,
            }))
        }
        _ => malformed(
            market(raw).map(Subscription::Trades),
            "trade missing market/fillId/makerSide/price/quantity",
        ),
    }
}

fn market_event(raw: Raw<'_>) -> Parsed {
    let Some(market) = market(&raw) else {
        return malformed(None, "market frame without a market");
    };
    let this = Some(Subscription::Market(market));
    let Some(height) = raw.height else {
        return malformed(this, "market frame without a height");
    };
    match raw.kind.as_deref() {
        Some("snapshot") => {
            let oracle_price = match raw.oracle_price {
                None => None,
                Some(op) => match parse_oracle_price(
                    op.status.as_deref(),
                    op.price,
                    op.publish_time_ms,
                    op.reason,
                ) {
                    Ok(v) => Some(v),
                    Err(e) => return malformed(this, format!("market snapshot {e}")),
                },
            };
            let funding = raw.funding.map(|f| MarketFundingSnapshot {
                funding_rate_bps: f.funding_rate_bps,
                funding_rate: f.funding_rate.map(FundingRate),
                cumulative_funding: f.cumulative_funding,
            });
            Parsed::message(WsMessage::MarketSnapshot(MarketSnapshot {
                market,
                height,
                oracle_price,
                funding,
            }))
        }
        Some("oraclePrice") => {
            match parse_oracle_price(
                raw.status.as_deref(),
                raw.price,
                raw.publish_time_ms,
                raw.reason,
            ) {
                Ok(oracle_price) => Parsed::message(WsMessage::OraclePrice(OraclePriceUpdate {
                    market,
                    height,
                    block_time_ms: raw.block_time_ms,
                    oracle_price,
                })),
                Err(e) => malformed(this, e),
            }
        }
        Some("funding") => match (raw.funding_rate_bps, raw.cumulative_funding) {
            (Some(funding_rate_bps), Some(cumulative_funding)) => {
                Parsed::message(WsMessage::MarketFunding(MarketFunding {
                    market,
                    height,
                    block_time_ms: raw.block_time_ms,
                    funding_rate_bps,
                    funding_rate: raw.funding_rate.map(FundingRate),
                    cumulative_funding,
                    timestamp_ms: raw.timestamp_ms,
                }))
            }
            _ => malformed(this, "funding missing fundingRateBps or cumulativeFunding"),
        },
        _ => Parsed::Ignore,
    }
}

fn account(raw: Raw<'_>) -> Parsed {
    let Some(owner) = raw.owner.as_deref().and_then(|o| o.parse().ok()) else {
        return malformed(None, "account frame without an owner");
    };
    let this = Some(Subscription::AccountEvents(owner));
    match raw.kind.as_deref() {
        Some("snapshot") => {
            let Some(account) = raw.account else {
                return malformed(this, "account snapshot without an account");
            };
            match decode_account(&account.data) {
                Ok(account) => Parsed::message(WsMessage::AccountSnapshot {
                    owner,
                    height: raw.height,
                    account: Box::new(WsAccount(account)),
                }),
                Err(reason) => malformed(this, reason),
            }
        }
        Some(_) => {
            let (Some(event_type), Some(height)) = (raw.event_type, raw.height) else {
                return malformed(this, "account event without an eventType or height");
            };
            // A block event's key (`height-N-kind-block-event-I`) is not a
            // hash; anything else must be one.
            let tx_hash = match raw.tx_hash.as_deref() {
                None => None,
                Some(key) if key.starts_with("height-") => None,
                Some(hash) => match TxHash::from_hex(hash) {
                    Ok(hash) => Some(hash),
                    Err(_) => return malformed(this, "account event txHash is not a hash"),
                },
            };
            let index = |i: Option<u64>| i.and_then(|i| u32::try_from(i).ok());
            let payload = raw.payload.unwrap_or(serde_json::Value::Null);
            Parsed::message(WsMessage::AccountEvent(AccountEvent {
                owner,
                height,
                tx_hash,
                tx_index: index(raw.tx_index),
                event_index: index(raw.event_index),
                event: Event::from(raw_from_json(&event_type, &payload)),
            }))
        }
        None => Parsed::Ignore,
    }
}

fn decode_account(data: &str) -> std::result::Result<AccountInfo, String> {
    let bytes = STANDARD
        .decode(data)
        .map_err(|e| format!("account snapshot base64: {e}"))?;
    proof_trading_sdk::msgpack::reject_floats(&bytes)
        .map_err(|e| format!("account snapshot: {e}"))?;
    reads::decode(&bytes, &reads::ACCOUNT_INFO).map_err(|e| format!("account snapshot: {e}"))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::panic)]
    use super::*;
    use crate::event::CancelReason;

    fn message(text: &str) -> WsMessage {
        WsMessage::parse(text).unwrap_or_else(|| panic!("no message from {text}"))
    }

    // Frames below are verbatim from wss://api.dev.proof.trade/ws (2026-11-10).

    #[test]
    fn orderbook_snapshot() {
        let m = message(
            r#"{"asks":[[74737000000,274,1],[74817000000,202,1]],"bids":[[74595000000,1137,1]],"channel":"orderbook","market":1,"snapshot":"initial","type":"snapshot"}"#,
        );
        let WsMessage::OrderbookSnapshot {
            market,
            height,
            seq,
            book,
        } = m
        else {
            panic!("{m:?}")
        };
        assert_eq!(market, 1);
        assert_eq!(height, None);
        assert_eq!(seq, None);
        assert_eq!(book.best_bid().unwrap().price, 74_595_000_000);
        assert_eq!(book.asks.len(), 2);
    }

    #[test]
    fn orderbook_update_uses_bid_ask() {
        let m = message(
            r#"{"channel":"orderbook","market":1,"orderCount":0,"price":74595000000,"side":"bid","totalQuantity":0,"type":"update"}"#,
        );
        let WsMessage::OrderbookUpdate { side, level, .. } = m else {
            panic!("{m:?}")
        };
        assert_eq!(side, Side::Buy);
        assert_eq!(level.quantity, 0, "zero quantity removes the level");
        let m = message(
            r#"{"channel":"orderbook","market":1,"orderCount":1,"price":74992000000,"side":"ask","totalQuantity":1336,"type":"update"}"#,
        );
        assert!(matches!(
            m,
            WsMessage::OrderbookUpdate {
                side: Side::Sell,
                ..
            }
        ));
    }

    #[test]
    fn control_frames() {
        assert!(matches!(parse(r#"{"id":5,"type":"pong"}"#), Parsed::Pong));
        assert!(matches!(
            parse(r#"{"channel":"orderbook","id":1,"type":"subscribed"}"#),
            Parsed::Ack(Some(1))
        ));
        let refusal = r#"{"channel":"accountEvents","code":401,"error":"unauthorized: provide X-Api-Key or signed account auth","id":3,"type":"error"}"#;
        assert!(matches!(
            parse(refusal),
            Parsed::Refused {
                code: Some(401),
                id: Some(3),
                ..
            }
        ));
        assert!(matches!(
            message(refusal),
            WsMessage::Refused {
                code: Some(401),
                subscription: None,
                ..
            }
        ));
    }

    #[test]
    fn trade_with_decimal_strings() {
        let m = message(
            r#"{"channel":"trades","type":"trade","market":1,"fillId":"375779","makerSide":"sell","price":"74737000000","quantity":"1","payload":{}}"#,
        );
        let WsMessage::Trade(t) = m else {
            panic!("{m:?}")
        };
        assert_eq!(t.fill_id, 375_779);
        assert_eq!(t.maker_side, Side::Sell);
        assert_eq!(t.price, 74_737_000_000);
    }

    #[test]
    fn account_snapshot_decodes_the_wire_account() {
        // An account never credited: AccountInfo all zero / empty.
        let m = message(
            r#"{"channel":"accountEvents","type":"snapshot","owner":"bdae2ddf5bde1e6a5be62bcd9e008106fca6dfd9","account":{"data":"mgCQAAAAAJAAAAA="},"height":10869421,"snapshot":"initial"}"#,
        );
        let WsMessage::AccountSnapshot {
            account, height, ..
        } = m
        else {
            panic!("{m:?}")
        };
        assert_eq!(account.balance, 0);
        assert_eq!(height, Some(10_869_421));
    }

    #[test]
    fn account_events_arrive_typed_with_the_raw_payload_kept() {
        let m = message(
            r#"{"channel":"accountEvents","type":"orderUpdate","eventType":"order_cancelled","owner":"bdae2ddf5bde1e6a5be62bcd9e008106fca6dfd9","height":7,"txHash":"8D4D7F2C1A5E0B6F3C9A2E7D1B4F8A6C0E3D5B7A9C1E2F4A6B8D0C2E4F6A8B0C","payload":{"client_order_id":"9","filled_quantity":"1","market":"1","order_id":"3211376","original_quantity":"260","owner":"bdae2ddf5bde1e6a5be62bcd9e008106fca6dfd9","reason":"user_requested","remaining_quantity":"259"}}"#,
        );
        let WsMessage::AccountEvent(e) = m else {
            panic!("{m:?}")
        };
        assert_eq!(e.height, 7);
        assert!(e.tx_hash.is_some());
        let Event::OrderCancelled(c) = &e.event else {
            panic!("{:?}", e.event)
        };
        assert_eq!((c.order_id, c.client_order_id), (3_211_376, Some(9)));
        assert_eq!(c.reason, CancelReason::UserRequested);

        let m = message(
            r#"{"channel":"accountEvents","type":"orderUpdate","eventType":"orders_cancelled","owner":"bdae2ddf5bde1e6a5be62bcd9e008106fca6dfd9","height":9,"txHash":"8D4D7F2C1A5E0B6F3C9A2E7D1B4F8A6C0E3D5B7A9C1E2F4A6B8D0C2E4F6A8B0C","payload":{"owner":"bdae2ddf5bde1e6a5be62bcd9e008106fca6dfd9","reason":"expired","orders":"[{\"outcome\":\"cancelled\",\"order_id\":\"3211376\",\"market\":\"1\",\"client_order_id\":\"9\",\"original_quantity\":\"260\",\"remaining_quantity\":\"259\",\"filled_quantity\":\"1\"}]"}}"#,
        );
        let WsMessage::AccountEvent(e) = m else {
            panic!("{m:?}")
        };
        let Event::OrdersCancelled(c) = &e.event else {
            panic!("{:?}", e.event)
        };
        assert_eq!(c.reason, CancelReason::Expired);
        assert!(matches!(
            c.orders.as_slice(),
            [crate::OrderCancellation::Cancelled {
                order_id: 3_211_376,
                client_order_id: Some(9),
                ..
            }]
        ));

        // A payload that does not match its event stays raw rather than mistyped.
        let m = message(
            r#"{"channel":"accountEvents","type":"fill","eventType":"trade_executed","owner":"bdae2ddf5bde1e6a5be62bcd9e008106fca6dfd9","height":8,"txHash":"height-8-kind-block-event-0","payload":{"price":"1"}}"#,
        );
        let WsMessage::AccountEvent(e) = m else {
            panic!("{m:?}")
        };
        assert!(matches!(&e.event, Event::Malformed(raw) if raw.kind == "trade_executed"));
        assert_eq!(e.tx_hash, None, "a block-event key is not a tx hash");
    }

    #[test]
    fn garbage_is_reported_not_dropped() {
        assert!(matches!(
            message("{"),
            WsMessage::Malformed {
                subscription: None,
                ..
            }
        ));
        assert!(matches!(
            message(r#"{"channel":"orderbook","type":"update","market":1}"#),
            WsMessage::Malformed {
                subscription: Some(Subscription::Orderbook(1)),
                ..
            }
        ));
        // orderCount missing or over u32: malformed, never a count of 0.
        for count in ["", r#","orderCount":4294967296"#] {
            let frame = format!(
                r#"{{"channel":"orderbook","market":1,"price":1,"side":"bid","totalQuantity":1,"type":"update"{count}}}"#
            );
            assert!(
                matches!(message(&frame), WsMessage::Malformed { .. }),
                "{frame}"
            );
        }
        // No height: malformed, never height 0 (which a baseline filter would drop).
        assert!(matches!(
            message(
                r#"{"channel":"accountEvents","type":"fill","eventType":"deposited","owner":"bdae2ddf5bde1e6a5be62bcd9e008106fca6dfd9","payload":{}}"#
            ),
            WsMessage::Malformed {
                subscription: Some(Subscription::AccountEvents(_)),
                ..
            }
        ));
    }

    #[test]
    fn account_auth_signs_the_gateway_layout() {
        let signer = Arc::new(proof_trading_sdk::LocalSigner::from_bytes(&[5; 32]));
        let auth = AccountAuth::new(signer.clone(), "exchange-devnet-1");
        let owner = Address::from_public_key(&signer.public_key());
        let p = auth.params(owner).unwrap();
        let ts = p["timestamp_ms"].as_u64().unwrap();

        let mut msg = b"ProofExchange-account-events-v1".to_vec();
        msg.extend_from_slice(&proof_trading_sdk::crypto::chain_id_from_string(
            "exchange-devnet-1",
        ));
        msg.extend_from_slice(owner.to_string().as_bytes());
        msg.extend_from_slice(&0_i64.to_be_bytes());
        msg.extend_from_slice(&ts.to_be_bytes());
        let expected = signer.try_sign(&msg).unwrap();
        assert_eq!(p["signature"], hex(&expected));
        assert_eq!(p["public_key"], hex(&signer.public_key()));
    }

    #[test]
    fn ws_url_follows_the_gateway() {
        let c = WsConfig::for_gateway(&ClientConfig::devnet());
        assert_eq!(c.url, "wss://api.dev.proof.trade/ws");
        let c = WsConfig::for_gateway(&ClientConfig::new("http://127.0.0.1:9080/"));
        assert_eq!(c.url, "ws://127.0.0.1:9080/ws");
    }

    #[test]
    fn orderbook_height_seq_and_last_parse() {
        let snap = message(
            r#"{"channel":"orderbook","type":"snapshot","market":1,"height":500,"seq":12,"bids":[[100,5,1]],"asks":[[101,3,2]],"snapshot":"initial"}"#,
        );
        let WsMessage::OrderbookSnapshot {
            market,
            height,
            seq,
            book,
        } = snap
        else {
            panic!("{snap:?}")
        };
        assert_eq!((market, height, seq), (1, Some(500), Some(12)));
        assert_eq!(book.best_bid().unwrap().price, 100);

        let upd = message(
            r#"{"channel":"orderbook","type":"update","market":1,"height":501,"seq":13,"side":"bid","price":100,"totalQuantity":7,"orderCount":2,"last":true}"#,
        );
        let WsMessage::OrderbookUpdate {
            market,
            height,
            seq,
            last,
            side,
            level,
        } = upd
        else {
            panic!("{upd:?}")
        };
        assert_eq!((market, height, seq, last), (1, Some(501), Some(13), true));
        assert_eq!((side, level.quantity), (Side::Buy, 7));

        let mid = message(
            r#"{"channel":"orderbook","type":"update","market":1,"height":502,"seq":14,"side":"ask","price":101,"totalQuantity":1,"orderCount":1}"#,
        );
        assert!(matches!(
            mid,
            WsMessage::OrderbookUpdate {
                height: Some(502),
                seq: Some(14),
                last: false,
                ..
            }
        ));
    }

    #[test]
    fn market_frames_parse_snapshot_and_live_events() {
        let snap = message(
            r#"{"channel":"market","type":"snapshot","snapshot":"initial","market":1,"height":123,"oraclePrice":{"status":"ok","price":98500000000,"publishTimeMs":1767225600050,"reason":null},"funding":{"fundingRateBps":-3,"fundingRate":-31250,"cumulativeFunding":-1234567}}"#,
        );
        let WsMessage::MarketSnapshot(s) = snap else {
            panic!("{snap:?}")
        };
        assert_eq!(
            s,
            MarketSnapshot {
                market: 1,
                height: 123,
                oracle_price: Some(OraclePrice::Ok {
                    price: 98_500_000_000,
                    publish_time_ms: Some(1_767_225_600_050),
                }),
                funding: Some(MarketFundingSnapshot {
                    funding_rate_bps: Some(-3),
                    funding_rate: Some(FundingRate(-31_250)),
                    cumulative_funding: Some(-1_234_567),
                }),
            }
        );

        let unavail = message(
            r#"{"channel":"market","type":"snapshot","snapshot":"initial","market":2,"height":50,"oraclePrice":{"status":"unavailable","price":null,"publishTimeMs":null,"reason":"expired_source"},"funding":null}"#,
        );
        let WsMessage::MarketSnapshot(u) = unavail else {
            panic!("{unavail:?}")
        };
        assert_eq!(
            u,
            MarketSnapshot {
                market: 2,
                height: 50,
                oracle_price: Some(OraclePrice::Unavailable {
                    reason: Some(OracleUnavailableReason::Known(OracleReason::ExpiredSource)),
                }),
                funding: None,
            }
        );

        // Conditional or binary market: no oracle price of its own.
        let conditional = message(
            r#"{"channel":"market","type":"snapshot","snapshot":"initial","market":8,"height":502,"oraclePrice":null,"funding":{"fundingRateBps":-3,"fundingRate":null,"cumulativeFunding":-100}}"#,
        );
        let WsMessage::MarketSnapshot(cond) = conditional else {
            panic!("{conditional:?}")
        };
        assert_eq!(cond.market, 8);
        assert_eq!(cond.height, 502);
        assert_eq!(cond.oracle_price, None);
        assert_eq!(
            cond.funding,
            Some(MarketFundingSnapshot {
                funding_rate_bps: Some(-3),
                funding_rate: None,
                cumulative_funding: Some(-100),
            })
        );

        let ok_price = message(
            r#"{"channel":"market","type":"oraclePrice","market":1,"height":124,"blockTimeMs":1767225600500,"status":"ok","price":98600000000,"publishTimeMs":1767225600450,"reason":null,"payload":{"valid_sources":"3"}}"#,
        );
        let WsMessage::OraclePrice(c) = ok_price else {
            panic!("{ok_price:?}")
        };
        assert_eq!(
            c,
            OraclePriceUpdate {
                market: 1,
                height: 124,
                block_time_ms: Some(1_767_225_600_500),
                oracle_price: OraclePrice::Ok {
                    price: 98_600_000_000,
                    publish_time_ms: Some(1_767_225_600_450),
                },
            }
        );

        let unavail_price = message(
            r#"{"channel":"market","type":"oraclePrice","market":2,"height":124,"blockTimeMs":1767225600500,"status":"unavailable","price":null,"publishTimeMs":null,"reason":"stale_price","payload":{"status":"stale"}}"#,
        );
        let WsMessage::OraclePrice(uc) = unavail_price else {
            panic!("{unavail_price:?}")
        };
        assert_eq!(
            uc,
            OraclePriceUpdate {
                market: 2,
                height: 124,
                block_time_ms: Some(1_767_225_600_500),
                oracle_price: OraclePrice::Unavailable {
                    reason: Some(OracleUnavailableReason::Other("stale_price".into())),
                },
            }
        );

        let funding = message(
            r#"{"channel":"market","type":"funding","market":1,"height":125,"blockTimeMs":1767225601000,"fundingRateBps":-3,"fundingRate":-31250,"cumulativeFunding":-1234567,"timestampMs":1767225600900,"payload":{}}"#,
        );
        let WsMessage::MarketFunding(f) = funding else {
            panic!("{funding:?}")
        };
        assert_eq!(
            f,
            MarketFunding {
                market: 1,
                height: 125,
                block_time_ms: Some(1_767_225_601_000),
                funding_rate_bps: -3,
                funding_rate: Some(FundingRate(-31_250)),
                cumulative_funding: -1_234_567,
                timestamp_ms: Some(1_767_225_600_900),
            }
        );

        for bad in [
            r#"{"channel":"market","type":"snapshot","market":1,"oraclePrice":{"status":"ok","price":100}}"#,
            r#"{"channel":"market","type":"snapshot","market":1,"height":1,"oraclePrice":{"status":"ok","price":null}}"#,
            r#"{"channel":"market","type":"snapshot","market":1,"height":1,"oraclePrice":{"status":"bogus"}}"#,
            r#"{"channel":"market","type":"oraclePrice","market":1,"height":1,"status":"ok"}"#,
            r#"{"channel":"market","type":"oraclePrice","market":1,"height":1,"price":100}"#,
            r#"{"channel":"market","type":"oraclePrice","market":1,"height":1,"status":"unknown"}"#,
            r#"{"channel":"market","type":"funding","market":1,"height":1,"fundingRateBps":1}"#,
        ] {
            assert!(
                matches!(
                    message(bad),
                    WsMessage::Malformed {
                        subscription: Some(Subscription::Market(1)),
                        ..
                    }
                ),
                "must report malformed: {bad}"
            );
        }
    }
}
