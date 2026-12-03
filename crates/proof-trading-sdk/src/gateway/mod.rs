//! Optional native gateway transport (feature `gateway`).
//!
//! [`GatewayClient`] is a bounded HTTPS client for the public API gateway. Each
//! method maps to one gateway route:
//!
//! | Method | Route |
//! | --- | --- |
//! | [`GatewayClient::chain_identity`] | `GET /v1/status` |
//! | [`GatewayClient::oracle_permissions`] | `GET /v1/oracle/permissions/{market}` |
//! | [`GatewayClient::account_valuation`] | `POST /info` (`clearinghouseState`) |
//! | [`GatewayClient::submit_signed_bytes`] | `POST /exchange` |
//! | [`GatewayClient::submit_signed_bytes_with_evidence`] | `POST /exchange`, refusal classified |
//! | [`GatewayClient::committed_receipt`] | `GET /v1/tx/{hash}` |
//!
//! This module holds no keys. It does not allocate nonces, retry automatically,
//! fall back to a node directly, or read operational oracle health. Every call
//! is one request, and the caller owns signing, nonces and reconciliation.
//!
//! A [`GatewayError`] with `reconcile_hash` set means a POST may have reached
//! the gateway. Keep the exact signed bytes and reconcile them by that hash.
//! Do not re-sign under a new nonce. A committed execution receipt is not an
//! oracle Fresh certificate.

mod permissions;
pub use permissions::*;

mod refusal;
use refusal::{ErrorBody, RefusalEvidence};
pub use refusal::{MaintenanceMode, PreAdmissionRefusal};

use crate::market_snapshot::{BlockHeight, ChainBinding};
use crate::query::AccountInfo;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use reqwest::{
    header::{HeaderMap, HeaderValue, RETRY_AFTER},
    Client, Method, Url,
};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fmt,
    num::NonZeroU32,
    time::{Duration, SystemTime},
};

const MAX_RESPONSE_BYTES: usize = 1_048_576;
// Fits below the gateway's default 8192-byte JSON body cap after base64 wrapping.
const MAX_SIGNED_BYTES: usize = 4096;

/// The gateway call a [`GatewayError`] came from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Operation {
    Configuration,
    ChainIdentity,
    OraclePermissions,
    AccountValuation,
    Submit,
    Receipt,
}
/// Why a gateway call failed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ErrorKind {
    /// [`GatewayClient::new`] refused the URL or options.
    InvalidConfiguration,
    /// A caller argument (address, hash, signed bytes) was malformed.
    InvalidInput,
    /// The request failed below HTTP (connect, TLS, reset).
    Transport,
    /// The total request deadline elapsed.
    Timeout,
    /// The response exceeded `max_response_bytes`.
    BodyTooLarge,
    /// The account-valuation read found no usable required mark: the node's
    /// typed `503 errorCode=MissingMark` answer. Distinct from a transport
    /// failure so callers can fall back instead of misreading oracle
    /// unavailability as an error.
    MissingMark,
    /// A non-success HTTP status.
    HttpStatus(u16),
    /// The body was not the shape the route promises.
    InvalidResponse,
    /// The gateway reported a transaction hash other than the one computed
    /// locally over the submitted bytes.
    HashMismatch,
    /// The gateway answered with a JSON-RPC error for an upstream read.
    RpcUnavailable,
}
/// A `Retry-After` hint. `Invalid` must not be treated as permission to
/// retry immediately.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RetryAfter {
    DelaySeconds(u64),
    At(SystemTime),
    Invalid,
}

/// Deliberately contains no URL, API key, raw response, signature or signed bytes;
/// `log` is only the gateway's own stated reason.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GatewayError {
    pub operation: Operation,
    pub kind: ErrorKind,
    pub retry_after: Option<RetryAfter>,
    /// A POST may have reached the gateway. Preserve and reconcile these exact
    /// bytes by this locally computed hash; do not allocate a replacement nonce.
    pub reconcile_hash: Option<TxHash>,
    /// The `log` the gateway put on a non-success submit answer, if any:
    /// its own statement of why, e.g. `internal encoding error`.
    pub log: Option<String>,
}
impl GatewayError {
    fn new(operation: Operation, kind: ErrorKind) -> Self {
        Self {
            operation,
            kind,
            retry_after: None,
            reconcile_hash: None,
            log: None,
        }
    }
    fn submission(mut self, hash: TxHash) -> Self {
        self.reconcile_hash = Some(hash);
        self
    }
}
impl fmt::Display for GatewayError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "gateway {:?}: {:?}", self.operation, self.kind)?;
        match &self.log {
            Some(log) => write!(f, " ({log})"),
            None => Ok(()),
        }
    }
}
impl std::error::Error for GatewayError {}

/// A CometBFT transaction hash: SHA-256 of the signed wire bytes. Displays as
/// 64 uppercase hex digits, the form `/v1/tx/{hash}` takes.
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct TxHash([u8; 32]);
impl TxHash {
    /// The hash the chain will assign to `bytes`, computed locally.
    pub fn of_signed_bytes(bytes: &[u8]) -> Self {
        Self(Sha256::digest(bytes).into())
    }
    pub fn from_bytes(bytes: [u8; 32]) -> Self {
        Self(bytes)
    }
    pub fn bytes(self) -> [u8; 32] {
        self.0
    }
    /// Parse 64 hex digits, with or without a `0x` prefix, in either case.
    pub fn from_hex(text: &str) -> Result<Self, GatewayError> {
        let text = text.strip_prefix("0x").unwrap_or(text);
        if text.len() != 64 {
            return Err(GatewayError::new(
                Operation::Receipt,
                ErrorKind::InvalidInput,
            ));
        }
        let mut bytes = [0u8; 32];
        for (pair, byte) in text.as_bytes().as_chunks::<2>().0.iter().zip(&mut bytes) {
            let digit = |c: u8| match c {
                b'0'..=b'9' => Some(c.wrapping_sub(b'0')),
                b'a'..=b'f' => Some(c.wrapping_sub(b'a').wrapping_add(10)),
                b'A'..=b'F' => Some(c.wrapping_sub(b'A').wrapping_add(10)),
                _ => None,
            };
            let hi = digit(pair[0])
                .ok_or_else(|| GatewayError::new(Operation::Receipt, ErrorKind::InvalidInput))?;
            let lo = digit(pair[1])
                .ok_or_else(|| GatewayError::new(Operation::Receipt, ErrorKind::InvalidInput))?;
            *byte = (hi << 4) | lo;
        }
        Ok(Self(bytes))
    }
}
impl fmt::Display for TxHash {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        for byte in self.0 {
            write!(f, "{byte:02X}")?;
        }
        Ok(())
    }
}
impl fmt::Debug for TxHash {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(self, f)
    }
}

/// [`GatewayClient`] construction options.
pub struct GatewayOptions {
    /// Total request deadline including response-body consumption (1ms..60s).
    pub timeout: Duration,
    /// Bounded regardless of absent/incorrect Content-Length (1..1MiB).
    pub max_response_bytes: usize,
    /// Header only; never a URL parameter and never included in diagnostics.
    pub api_key: Option<String>,
}
impl Default for GatewayOptions {
    fn default() -> Self {
        Self {
            timeout: Duration::from_secs(10),
            max_response_bytes: 262_144,
            api_key: None,
        }
    }
}
impl fmt::Debug for GatewayOptions {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("GatewayOptions")
            .field("timeout", &self.timeout)
            .field("max_response_bytes", &self.max_response_bytes)
            .field("api_key", &self.api_key.as_ref().map(|_| "[REDACTED]"))
            .finish()
    }
}

/// Bounded, gateway-only native transport. See the [module docs](self).
///
/// Cheap to clone: clones share one connection pool.
#[derive(Clone)]
pub struct GatewayClient {
    client: Client,
    base: Url,
    max_response_bytes: usize,
}
impl fmt::Debug for GatewayClient {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("GatewayClient { endpoint: [REDACTED] }")
    }
}
/// The chain the gateway's upstream node serves, from `GET /v1/status`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChainIdentity {
    /// The CometBFT network name, e.g. `exchange-devnet-1`.
    pub network: String,
    /// `chain_id_from_string(network)`: the 32 bytes every signature binds.
    pub chain_binding: ChainBinding,
    pub latest_height: BlockHeight,
    /// Provider capture must be checked against consensus time, never local time alone.
    pub latest_block_time_ms: u64,
    /// Always false on the `market_snapshot` reads, which refuse a node that is
    /// still catching up rather than reporting one.
    pub catching_up: bool,
}
/// A transaction's execution result once it is in a block. `code == 0` is
/// execution success; any other value is an engine error code (see
/// [`crate::errors`]).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CommittedReceipt {
    pub hash: TxHash,
    pub height: BlockHeight,
    pub code: u32,
    /// The engine's execution log, forwarded unchanged. For a failure it
    /// names the reason; [`crate::decode_exec_error_kind`] needs it to read
    /// code 50. Empty from the market snapshot client, which reads its own
    /// evidence.
    pub log: String,
    /// The transaction's ABCI events in emission order (`order_placed`,
    /// `trade_executed`, ...). Empty from the market snapshot client.
    pub events: Vec<TxEvent>,
}

/// One ABCI event a committed transaction emitted.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct TxEvent {
    /// The engine's event name, e.g. `order_placed`.
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default, deserialize_with = "null_as_default")]
    pub attributes: Vec<TxAttribute>,
}

/// One `key = value` attribute of a [`TxEvent`].
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct TxAttribute {
    pub key: String,
    #[serde(default, deserialize_with = "null_as_default")]
    pub value: String,
}

impl TxEvent {
    /// The value of the first attribute named `key`.
    #[must_use]
    pub fn attribute(&self, key: &str) -> Option<&str> {
        self.attributes
            .iter()
            .find(|a| a.key == key)
            .map(|a| a.value.as_str())
    }
}
/// `R` is what a pre-admission rejection carries: `()` from
/// `submit_signed_bytes`, the classified [`PreAdmissionRefusal`] from
/// `submit_signed_bytes_with_evidence`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SubmissionOutcome<R = ()> {
    /// The gateway waited for the block and reports the execution result.
    Committed(CommittedReceipt),
    /// The engine's reject code; the tx will never enter a block. From
    /// CheckTx, or from the gateway before broadcast (bad signature, undecodable).
    CheckTxRejected {
        hash: TxHash,
        code: NonZeroU32,
        /// The engine's log, unchanged; [`crate::decode_exec_error_kind`]
        /// needs it to read code 50. Empty when the gateway sent none.
        log: String,
    },
    /// Broadcast or possibly in flight with no verdict yet; reconcile by hash.
    Pending { hash: TxHash },
    /// The gateway refused this attempt before admitting it.
    ///
    /// This covers this attempt only. It does not prove that an earlier
    /// attempt of the same bytes did not land: reconcile by `hash` with
    /// `committed_receipt` before re-signing. With
    /// `submit_signed_bytes_with_evidence` the cause is a classified
    /// [`PreAdmissionRefusal`].
    RejectedBeforeAdmission { hash: TxHash, refusal: R },
}
/// The result of one `POST /exchange`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Submission<R = ()> {
    pub outcome: SubmissionOutcome<R>,
    /// The gateway's `Retry-After` hint, if it sent one.
    pub retry_after: Option<RetryAfter>,
}

/// A submission whose pre-admission rejection names its refusal. Every outcome
/// retains the locally calculated hash, including a refusal.
pub type SubmissionEvidence = Submission<PreAdmissionRefusal>;

#[derive(Deserialize)]
struct EncodedRead {
    data: String,
}
#[derive(Deserialize)]
struct Rpc<T> {
    result: Option<T>,
    error: Option<serde_json::Value>,
}
#[derive(Deserialize)]
struct StatusRead {
    node_info: NodeInfo,
    sync_info: SyncInfo,
}
#[derive(Deserialize)]
struct NodeInfo {
    network: String,
}
#[derive(Deserialize)]
struct SyncInfo {
    latest_block_height: String,
    latest_block_time: String,
    catching_up: bool,
}
#[derive(Serialize)]
struct SignedRequest {
    action: String,
}

/// The `POST /info` request body, tagged by `type` as the gateway reads it.
#[derive(Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum InfoRequest<'a> {
    ClearinghouseState { user: &'a str },
}

/// The node's query-error body; only `errorCode` is read.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct QueryErrorBody {
    error_code: Option<String>,
}

/// A body carrying `errorCode=MissingMark`: the required account-valuation
/// mark was unavailable, not the request or the node.
fn missing_mark_envelope(bytes: &[u8]) -> bool {
    serde_json::from_slice::<QueryErrorBody>(bytes)
        .is_ok_and(|body| body.error_code.as_deref() == Some("MissingMark"))
}

/// The 40-hex-digit owner address without its optional `0x` prefix, as the
/// gateway validates it.
fn valuation_address(user: &str) -> Result<&str, GatewayError> {
    let addr = user.strip_prefix("0x").unwrap_or(user);
    if addr.len() == 40 && addr.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        Ok(addr)
    } else {
        Err(GatewayError::new(
            Operation::AccountValuation,
            ErrorKind::InvalidInput,
        ))
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SubmitRead {
    status: String,
    tx_hash: Option<String>,
    code: Option<u32>,
    height: Option<u64>,
    #[serde(default, deserialize_with = "null_as_default")]
    log: String,
    #[serde(default, deserialize_with = "null_as_default")]
    events: Vec<TxEvent>,
}

/// The gateway forwards chain fields as it got them, so `null` and a missing
/// key both mean empty.
fn null_as_default<'de, D, T>(d: D) -> Result<T, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Default + Deserialize<'de>,
{
    Ok(Option::<T>::deserialize(d)?.unwrap_or_default())
}

#[derive(Deserialize)]
struct TxRead {
    hash: String,
    height: String,
    tx_result: TxExecution,
}
#[derive(Deserialize)]
struct TxExecution {
    code: u32,
    #[serde(default, deserialize_with = "null_as_default")]
    log: String,
    #[serde(default, deserialize_with = "null_as_default")]
    events: Vec<TxEvent>,
}

struct ResponseBody {
    status: reqwest::StatusCode,
    bytes: Vec<u8>,
    retry_after: Option<RetryAfter>,
}
impl ResponseBody {
    fn decode<T: DeserializeOwned>(&self, operation: Operation) -> Result<T, GatewayError> {
        serde_json::from_slice(&self.bytes).map_err(|_| GatewayError {
            retry_after: self.retry_after,
            ..GatewayError::new(operation, ErrorKind::InvalidResponse)
        })
    }
}
fn decimal(text: &str, operation: Operation) -> Result<u64, GatewayError> {
    if text.is_empty()
        || (text.len() > 1 && text.starts_with('0'))
        || !text.bytes().all(|b| b.is_ascii_digit())
    {
        return Err(GatewayError::new(operation, ErrorKind::InvalidResponse));
    }
    text.parse()
        .map_err(|_| GatewayError::new(operation, ErrorKind::InvalidResponse))
}
fn matching_hash(text: &str, expected: TxHash, operation: Operation) -> Result<(), GatewayError> {
    if TxHash::from_hex(text)
        .map_err(|_| GatewayError::new(operation, ErrorKind::InvalidResponse))?
        != expected
    {
        return Err(GatewayError::new(operation, ErrorKind::HashMismatch));
    }
    Ok(())
}
fn rpc_result<T>(rpc: Rpc<T>, operation: Operation) -> Result<T, GatewayError> {
    match (rpc.result, rpc.error) {
        (Some(value), None) => Ok(value),
        (None, Some(_)) => Err(GatewayError::new(operation, ErrorKind::RpcUnavailable)),
        _ => Err(GatewayError::new(operation, ErrorKind::InvalidResponse)),
    }
}
fn retry_after(headers: &HeaderMap) -> Option<RetryAfter> {
    let mut values = headers.get_all(RETRY_AFTER).iter();
    let value = values.next()?;
    if values.next().is_some() {
        return Some(RetryAfter::Invalid);
    }
    let Ok(text) = value.to_str() else {
        return Some(RetryAfter::Invalid);
    };
    if !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit()) {
        return Some(
            text.parse::<u64>()
                .map(RetryAfter::DelaySeconds)
                .unwrap_or(RetryAfter::Invalid),
        );
    }
    Some(
        httpdate::parse_http_date(text)
            .map(RetryAfter::At)
            .unwrap_or(RetryAfter::Invalid),
    )
}

impl GatewayClient {
    /// The hardened HTTP client this gateway client sends through (no
    /// redirects, retries or proxy; the API key as a default header). Share
    /// it for other gateway reads so they reuse the same connection pool.
    #[must_use]
    pub fn http(&self) -> &Client {
        &self.client
    }

    /// HTTPS for remote hosts; HTTP requires a URL-normalized loopback IP (no
    /// DNS names). Numeric IPv4 aliases that normalize to loopback are allowed.
    /// No credentials in URLs, redirect following, environment proxy, or node fallback.
    pub fn new(gateway_url: &str, options: GatewayOptions) -> Result<Self, GatewayError> {
        let invalid =
            || GatewayError::new(Operation::Configuration, ErrorKind::InvalidConfiguration);
        let base = Url::parse(gateway_url).map_err(|_| invalid())?;
        let loopback = base.host_str().is_some_and(|h| {
            h.trim_matches(['[', ']'])
                .parse::<std::net::IpAddr>()
                .is_ok_and(|ip| ip.is_loopback())
        });
        if !(base.scheme() == "https" || (base.scheme() == "http" && loopback))
            || base.host_str().is_none()
            || !base.username().is_empty()
            || base.password().is_some()
            || base.query().is_some()
            || base.fragment().is_some()
            || base.path() != "/"
            || options.timeout < Duration::from_millis(1)
            || options.timeout > Duration::from_secs(60)
            || options.max_response_bytes == 0
            || options.max_response_bytes > MAX_RESPONSE_BYTES
        {
            return Err(invalid());
        }
        let mut headers = HeaderMap::new();
        if let Some(key) = options.api_key {
            if key.is_empty() {
                return Err(invalid());
            }
            let mut value = HeaderValue::from_str(&key).map_err(|_| invalid())?;
            value.set_sensitive(true);
            headers.insert("X-Api-Key", value);
        }
        let client = Client::builder()
            .timeout(options.timeout)
            .connect_timeout(options.timeout)
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .no_proxy()
            .default_headers(headers)
            .build()
            .map_err(|_| invalid())?;
        Ok(Self {
            client,
            base,
            max_response_bytes: options.max_response_bytes,
        })
    }

    async fn request(
        &self,
        operation: Operation,
        method: Method,
        path: &str,
        body: Option<&SignedRequest>,
    ) -> Result<ResponseBody, GatewayError> {
        self.request_body(
            operation,
            method,
            path,
            body,
            ErrorBody::Refuse,
            self.max_response_bytes,
        )
        .await
    }

    async fn read_with_limit(
        &self,
        operation: Operation,
        path: &str,
        max_bytes: usize,
    ) -> Result<ResponseBody, GatewayError> {
        self.request_body::<SignedRequest>(
            operation,
            Method::GET,
            path,
            None,
            ErrorBody::Refuse,
            max_bytes,
        )
        .await
    }

    async fn request_body<B: Serialize + ?Sized>(
        &self,
        operation: Operation,
        method: Method,
        path: &str,
        body: Option<&B>,
        error_body: ErrorBody,
        max_bytes: usize,
    ) -> Result<ResponseBody, GatewayError> {
        let url = self
            .base
            .join(path)
            .map_err(|_| GatewayError::new(operation, ErrorKind::InvalidInput))?;
        let mut request = self.client.request(method, url);
        if let Some(body) = body {
            request = request.json(body);
        }
        let map_transport = |error: reqwest::Error| {
            GatewayError::new(
                operation,
                if error.is_timeout() {
                    ErrorKind::Timeout
                } else {
                    ErrorKind::Transport
                },
            )
        };
        let mut response = request.send().await.map_err(map_transport)?;
        let retry_after = retry_after(response.headers());
        let error = |kind| GatewayError {
            retry_after,
            ..GatewayError::new(operation, kind)
        };
        let status = response.status();
        if !status.is_success() && error_body == ErrorBody::Refuse {
            return Err(error(ErrorKind::HttpStatus(response.status().as_u16())));
        }
        if response
            .content_length()
            .is_some_and(|n| n > max_bytes as u64)
        {
            return Err(error(ErrorKind::BodyTooLarge));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|e| {
            let mut e = map_transport(e);
            e.retry_after = retry_after;
            e
        })? {
            if chunk.len() > max_bytes.saturating_sub(bytes.len()) {
                return Err(error(ErrorKind::BodyTooLarge));
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(ResponseBody {
            status,
            bytes,
            retry_after,
        })
    }

    /// `GET /v1/status`: the network name, its 32-byte chain binding (the
    /// signing `chain_id`) and the latest committed height.
    pub async fn chain_identity(&self) -> Result<ChainIdentity, GatewayError> {
        let op = Operation::ChainIdentity;
        let body = self.request(op, Method::GET, "/v1/status", None).await?;
        let status: StatusRead = rpc_result(body.decode(op)?, op)?;
        let network = status.node_info.network;
        if network.is_empty() || network.len() > 128 || network.chars().any(char::is_control) {
            return Err(GatewayError::new(op, ErrorKind::InvalidResponse));
        }
        let timestamp = chrono::DateTime::parse_from_rfc3339(&status.sync_info.latest_block_time)
            .map_err(|_| GatewayError::new(op, ErrorKind::InvalidResponse))?
            .timestamp_millis();
        let latest_block_time_ms = u64::try_from(timestamp)
            .map_err(|_| GatewayError::new(op, ErrorKind::InvalidResponse))?;
        Ok(ChainIdentity {
            chain_binding: ChainBinding::of_network(&network)
                .ok_or_else(|| GatewayError::new(op, ErrorKind::InvalidResponse))?,
            network,
            latest_height: BlockHeight::new(decimal(&status.sync_info.latest_block_height, op)?)
                .ok_or_else(|| GatewayError::new(op, ErrorKind::InvalidResponse))?,
            latest_block_time_ms,
            catching_up: status.sync_info.catching_up,
        })
    }

    /// `GET /v1/oracle/permissions/{market}`: which actions the market's
    /// oracle state currently permits.
    pub async fn oracle_permissions(
        &self,
        market: NonZeroU32,
    ) -> Result<OraclePermissions, GatewayError> {
        self.oracle_permissions_with_limit(market, self.max_response_bytes)
            .await
    }

    /// Read oracle permissions with an explicit response body limit in bytes.
    pub async fn oracle_permissions_with_limit(
        &self,
        market: NonZeroU32,
        max_bytes: usize,
    ) -> Result<OraclePermissions, GatewayError> {
        let op = Operation::OraclePermissions;
        let body = self
            .read_with_limit(op, &format!("/v1/oracle/permissions/{market}"), max_bytes)
            .await?;
        let read: EncodedRead = body.decode(op)?;
        let bytes = STANDARD
            .decode(read.data)
            .map_err(|_| GatewayError::new(op, ErrorKind::InvalidResponse))?;
        permissions::decode(&bytes, market.get())
    }

    /// Sends the supplied signed envelope exactly once, byte-for-byte. A timeout,
    /// bad response, hash mismatch or HTTP failure never proves non-inclusion.
    pub async fn submit_signed_bytes(&self, bytes: &[u8]) -> Result<Submission, GatewayError> {
        self.submit_once(bytes).await
    }

    /// One exact-byte POST with strictly classified, per-attempt refusal
    /// evidence. HTTP 401/429/503/404 alone is never terminal. The caller must
    /// qualify the gateway contract and prove this was its sole attempt before
    /// retiring pending bytes; refusal cannot settle earlier ambiguity.
    /// Header Retry-After wins (including Invalid); only an absent header uses
    /// JSON retryAfterMs, conservatively rounded up to whole seconds.
    pub async fn submit_signed_bytes_with_evidence(
        &self,
        bytes: &[u8],
    ) -> Result<SubmissionEvidence, GatewayError> {
        self.submit_once(bytes).await
    }

    /// The account-valuation read (`POST /info` with `clearinghouseState`).
    /// The gateway passes the node's `503 errorCode=MissingMark` answer
    /// through; it maps to [`ErrorKind::MissingMark`], and every other
    /// non-success status to [`ErrorKind::HttpStatus`].
    pub async fn account_valuation(&self, user: &str) -> Result<AccountInfo, GatewayError> {
        let op = Operation::AccountValuation;
        let addr = valuation_address(user)?;
        let body = self
            .request_body(
                op,
                Method::POST,
                "/info",
                Some(&InfoRequest::ClearinghouseState { user: addr }),
                ErrorBody::Classify,
                self.max_response_bytes,
            )
            .await?;
        if !body.status.is_success() {
            let kind = if body.status.as_u16() == 503 && missing_mark_envelope(&body.bytes) {
                ErrorKind::MissingMark
            } else {
                ErrorKind::HttpStatus(body.status.as_u16())
            };
            return Err(GatewayError {
                retry_after: body.retry_after,
                ..GatewayError::new(op, kind)
            });
        }
        let envelope: EncodedRead = body.decode(op)?;
        let bytes = STANDARD
            .decode(envelope.data)
            .map_err(|_| GatewayError::new(op, ErrorKind::InvalidResponse))?;
        rmp_serde::from_slice(&bytes).map_err(|_| GatewayError::new(op, ErrorKind::InvalidResponse))
    }

    async fn submit_once<R: RefusalEvidence>(
        &self,
        bytes: &[u8],
    ) -> Result<Submission<R>, GatewayError> {
        let op = Operation::Submit;
        if bytes.is_empty() || bytes.len() > MAX_SIGNED_BYTES {
            return Err(GatewayError::new(op, ErrorKind::InvalidInput));
        }
        let hash = TxHash::of_signed_bytes(bytes);
        let result = async {
            let mut body = self
                .request_body(
                    op,
                    Method::POST,
                    "/exchange",
                    Some(&SignedRequest {
                        action: STANDARD.encode(bytes),
                    }),
                    R::ERROR_BODY,
                    self.max_response_bytes,
                )
                .await?;
            if R::ERROR_BODY == ErrorBody::Classify && body.retry_after.is_none() {
                body.retry_after = refusal::retry_after_body(&body.bytes);
            }
            let read: SubmitRead = body.decode(op).map_err(|mut error| {
                if !body.status.is_success() {
                    error.kind = ErrorKind::HttpStatus(body.status.as_u16());
                }
                error
            })?;
            let invalid = || GatewayError {
                retry_after: body.retry_after,
                ..GatewayError::new(op, ErrorKind::InvalidResponse)
            };
            if let Some(h) = &read.tx_hash {
                matching_hash(h, hash, op).map_err(|mut e| {
                    e.retry_after = body.retry_after;
                    e
                })?;
            }
            // `status` is the gateway's statement of where the submission
            // ended; any other body did not come from its exchange handler.
            let gateway_log = Some(read.log.clone()).filter(|l| !l.is_empty());
            let http_error = || GatewayError {
                retry_after: body.retry_after,
                log: gateway_log.clone(),
                ..GatewayError::new(op, ErrorKind::HttpStatus(body.status.as_u16()))
            };
            let has_hash = read.tx_hash.is_some();
            let SubmitRead {
                status,
                code,
                height,
                log,
                events,
                ..
            } = read;
            let outcome = match (status.as_str(), code, height) {
                ("refused", None, None) if !has_hash => match R::classify(&body.bytes) {
                    Some(refusal) => SubmissionOutcome::RejectedBeforeAdmission { hash, refusal },
                    None if body.status.is_success() => return Err(invalid()),
                    None => return Err(http_error()),
                },
                _ if !body.status.is_success() => return Err(http_error()),
                // `height` says the tx reached a block; `ok` is a clean
                // execution, `error` there is the engine failing it.
                ("ok" | "error", Some(code), Some(height))
                    if has_hash && (status == "ok") == (code == 0) =>
                {
                    SubmissionOutcome::Committed(CommittedReceipt {
                        hash,
                        code,
                        height: BlockHeight::new(height).ok_or_else(invalid)?,
                        log,
                        events,
                    })
                }
                ("error", Some(code), None) => SubmissionOutcome::CheckTxRejected {
                    hash,
                    code: NonZeroU32::new(code).ok_or_else(invalid)?,
                    log,
                },
                ("pending", None, None) if has_hash => SubmissionOutcome::Pending { hash },
                _ => return Err(invalid()),
            };
            Ok(Submission {
                outcome,
                retry_after: body.retry_after,
            })
        }
        .await;
        result.map_err(|e: GatewayError| e.submission(hash))
    }

    /// `GET /v1/tx/{hash}`: the committed receipt for an exact hash.
    ///
    /// No polling or retry is hidden here. An error (including 404, 500 or not
    /// yet indexed) is nonterminal: keep the transaction pending and reconcile
    /// later. Not found never proves the transaction cannot still execute.
    pub async fn committed_receipt(&self, hash: TxHash) -> Result<CommittedReceipt, GatewayError> {
        self.committed_receipt_with_limit(hash, self.max_response_bytes)
            .await
    }

    /// Read a committed receipt with an explicit response body limit in bytes.
    pub async fn committed_receipt_with_limit(
        &self,
        hash: TxHash,
        max_bytes: usize,
    ) -> Result<CommittedReceipt, GatewayError> {
        let op = Operation::Receipt;
        let body = self
            .read_with_limit(op, &format!("/v1/tx/{hash}"), max_bytes)
            .await?;
        let read: TxRead = rpc_result(body.decode(op)?, op)?;
        matching_hash(&read.hash, hash, op)?;
        Ok(CommittedReceipt {
            hash,
            height: BlockHeight::new(decimal(&read.height, op)?)
                .ok_or_else(|| GatewayError::new(op, ErrorKind::InvalidResponse))?,
            code: read.tx_result.code,
            log: read.tx_result.log,
            events: read.tx_result.events,
        })
    }
}
