//! WebAssembly bindings for the `proof-trading-sdk` Rust core.
//!
//! This is the JS/WASM spoke of the wheel-and-spokes SDK (the sibling of the
//! PyO3 crate). It exposes the value-bearing codec + signing path through the
//! authoritative Rust core so the TypeScript SDK produces bytes that are
//! **identical to the exchange engine by construction** — see
//! `docs/adr/0001-wasm-core-vs-parallel-types.md`.
//!
//! The `encode_payload` / `decode_payload` bridge uses `serde_wasm_bindgen`
//! exactly where the PyO3 crate uses `pythonize`: it hands the core's
//! `encode_payload_dyn` / `decode_payload_dyn` a serde (de)serializer over a
//! JS value, so there is no per-language field-order reimplementation.

extern crate proof_trading_sdk as core_sdk;

use core_sdk::codec;
use core_sdk::crypto;
use core_sdk::governance;
use core_sdk::reads::{self, Shape, ACCOUNT_INFO, EVENT_INFO, MARKET_CONFIG};
use core_sdk::registered;
use core_sdk::types::ExecError;
use wasm_bindgen::prelude::*;

/// Map a core `ExecError` to a JS exception without leaking key material.
fn to_js(e: ExecError) -> JsError {
    JsError::new(&format!("{e:?}"))
}

fn arr32(bytes: &[u8], what: &str) -> Result<[u8; 32], JsError> {
    bytes
        .try_into()
        .map_err(|_| JsError::new(&format!("{what} must be exactly 32 bytes")))
}

fn arr64(bytes: &[u8], what: &str) -> Result<[u8; 64], JsError> {
    bytes
        .try_into()
        .map_err(|_| JsError::new(&format!("{what} must be exactly 64 bytes")))
}

/// Encode the pending-deposits cursor: `signature` (exactly 64 bytes), then
/// `top_index` and `inner_index` as big-endian `u16`, `0xffff` for an absent
/// inner index. See `reads::deposit_cursor_bytes`.
#[wasm_bindgen]
pub fn deposit_cursor_bytes(
    signature: &[u8],
    top_index: u16,
    inner_index: Option<u16>,
) -> Result<Vec<u8>, JsError> {
    let signature = arr64(signature, "solanaTxSig")?;
    Ok(reads::deposit_cursor_bytes(
        &signature,
        core_sdk::types::DepositLocator {
            top_index,
            inner_index,
        },
    )
    .to_vec())
}

/// Encode a structured action payload (a JS object with the core's snake_case
/// field names) into authoritative MessagePack wire bytes, via the core's
/// `encode_payload_dyn`. The returned bytes match `rmp-serde` — and therefore
/// the exchange engine — byte-for-byte.
#[wasm_bindgen]
pub fn encode_payload(action_type: u8, fields: JsValue) -> Result<Vec<u8>, JsError> {
    let de = serde_wasm_bindgen::Deserializer::from(fields);
    codec::encode_payload_dyn(action_type, de).map_err(to_js)
}

/// Decode MessagePack payload bytes for `action_type` back into a JS object,
/// via the core's `decode_payload_dyn`. Inverse of [`encode_payload`].
#[wasm_bindgen]
pub fn decode_payload(action_type: u8, payload: &[u8]) -> Result<JsValue, JsError> {
    // Serialize 64-bit ints as JS BigInt so u64 fields past 2^53 (e.g. price /
    // quantity) survive without being rounded to the nearest f64. Smaller ints
    // (u32 market ids, bps) still come back as plain Numbers — matching the TS
    // `types.ts` field types (number vs bigint).
    let ser = serde_wasm_bindgen::Serializer::new().serialize_large_number_types_as_bigints(true);
    codec::decode_payload_dyn(action_type, payload, &ser).map_err(to_js)
}

/// Strict, type-preserving MessagePack preflight for gateway read payloads.
///
/// Rejects the float families (`0xca` f32 / `0xcb` f64) that the JS decoder
/// would otherwise fold into a plain number — letting an integral float pass a
/// `Number.isSafeInteger` check where Python keeps it distinct — along with
/// extensions, non-UTF-8 strings, duplicate map keys, over-deep nesting and
/// trailing bytes. See `proof_trading_sdk::msgpack`.
#[wasm_bindgen]
pub fn reject_floats(bytes: &[u8]) -> Result<(), JsError> {
    core_sdk::msgpack::reject_floats(bytes).map_err(|e| JsError::new(&e.to_string()))
}

fn to_bigint_js<T: serde::Serialize>(value: &T) -> Result<JsValue, JsError> {
    let ser = serde_wasm_bindgen::Serializer::new().serialize_large_number_types_as_bigints(true);
    value
        .serialize(&ser)
        .map_err(|e| JsError::new(&e.to_string()))
}

/// Node read responses whose type is in the wire contract.
#[wasm_bindgen]
#[derive(Clone, Copy)]
pub enum ReadKind {
    /// `Vec<MarketConfig>` (`GET /v1/markets`).
    Markets = 0,
    /// `Vec<EventInfo>` (`GET /v1/events`).
    Events = 1,
    /// `Option<EventInfo>` (`GET /v1/event/{id}`).
    Event = 2,
    /// `AccountInfo` (`GET /v1/account/{owner}`).
    Account = 3,
    /// One `AdminAction`, as stored on a proposal.
    AdminAction = 4,
    /// The bridge's governance state (`/v2/bridge/status`).
    BridgeStatus = 8,
    /// The operator registry at one epoch (`/v2/bridge/registry[/{epoch}]`).
    BridgeRegistry = 9,
    /// One page of pending withdrawals with their recorded payouts and
    /// votes (`/v2/bridge/pending-withdrawals`).
    PendingWithdrawals = 10,
    /// One page of pending deposits with their voted readings
    /// (`/v2/bridge/pending-deposits`).
    PendingDeposits = 11,
    /// The governed payout vault and rent wallet, or nil while unset
    /// (`/v2/bridge/payout-config`).
    BridgePayoutConfig = 12,
    /// One page of the agreed-deposit credit queue, oldest first
    /// (`/v2/bridge/agreed-deposits`).
    AgreedDeposits = 13,
    /// One page of agreed deposits no receipt window can admit
    /// (`/v2/bridge/parked-deposits`).
    ParkedDeposits = 14,
    /// `query_v2::AuthorizedAgents`, a current bounded map-encoded grant list.
    AuthorizedAgents = 5,
    /// `query_v2::InsuranceFundDirectory` (`GET /v2/insurance-funds?witness=1`).
    InsuranceFundDirectory = 6,
    /// `query_v2::InsuranceFundState` (`GET /v2/insurance-fund/{pool}?witness=1`).
    InsuranceFundState = 7,
    /// `query_v2::Account` (`GET /v2/account/{owner}`).
    AccountV2 = 15,
    /// `query_v2::FinancialState` (`GET /v2/financial/state`), as
    /// `{ state, fee_override_seq_reported }`: `false` when the node predates
    /// `fee_override_seq`, so each account's `null` does not mean "never set".
    FinancialStateV2 = 16,
    /// The validator set consensus runs, or nil on a chain with no recorded
    /// set (`GET /v2/validators`).
    Validators = 17,
}

/// A version 2 financial read and whether its node reported `fee_override_seq`.
#[derive(serde::Serialize)]
struct FinancialStateRead<'a> {
    state: &'a core_sdk::query::FinancialState,
    fee_override_seq_reported: bool,
}

fn decode_as<T: serde::de::DeserializeOwned + serde::Serialize>(
    bytes: &[u8],
) -> Result<JsValue, JsError> {
    let value: T = rmp_serde::from_slice(bytes).map_err(|e| JsError::new(&e.to_string()))?;
    to_bigint_js(&value)
}

fn decode_records<T: serde::de::DeserializeOwned + serde::Serialize>(
    bytes: &[u8],
    shape: &Shape,
) -> Result<JsValue, JsError> {
    let value: T = reads::decode(bytes, shape).map_err(|e| JsError::new(&e.to_string()))?;
    to_bigint_js(&value)
}

/// Decode a node read response into serde-shaped JS (u64/i64 as BigInt).
/// A market or events listing over `reads::MAX_LISTING_BYTES` is refused, then
/// floats, extensions, duplicate keys and trailing bytes are refused.
/// Fields an engine appends to a stored record after the pinned wire are
/// ignored; an `AdminAction` is decoded exactly.
#[wasm_bindgen]
pub fn decode_read(kind: ReadKind, bytes: &[u8]) -> Result<JsValue, JsError> {
    if matches!(kind, ReadKind::Markets | ReadKind::Events)
        && bytes.len() > reads::MAX_LISTING_BYTES
    {
        return Err(JsError::new(&format!(
            "listing payload is too large: {} bytes, at most {}",
            bytes.len(),
            reads::MAX_LISTING_BYTES
        )));
    }
    core_sdk::msgpack::reject_floats(bytes).map_err(|e| JsError::new(&e.to_string()))?;
    match kind {
        ReadKind::Markets => decode_records::<Vec<core_sdk::types::MarketConfig>>(
            bytes,
            &Shape::List(&MARKET_CONFIG),
        ),
        ReadKind::Events => {
            decode_records::<Vec<core_sdk::types::EventInfo>>(bytes, &Shape::List(&EVENT_INFO))
        }
        ReadKind::Event => decode_records::<Option<core_sdk::types::EventInfo>>(
            bytes,
            &Shape::Optional(&EVENT_INFO),
        ),
        ReadKind::Account => decode_records::<core_sdk::query::AccountInfo>(bytes, &ACCOUNT_INFO),
        ReadKind::AccountV2 => {
            let view = core_sdk::query::decode_account_view(bytes)
                .map_err(|error| JsError::new(&error))?;
            to_bigint_js(&view)
        }
        ReadKind::FinancialStateV2 => {
            let (state, fee_override_seq_reported) = core_sdk::query::decode_financial_state(bytes)
                .map_err(|error| JsError::new(&error))?;
            to_bigint_js(&FinancialStateRead {
                state: &state,
                fee_override_seq_reported,
            })
        }
        ReadKind::Validators => decode_as::<Option<Vec<core_sdk::query_v2::Validator>>>(bytes),
        ReadKind::AdminAction => decode_as::<governance::AdminAction>(bytes),
        // Preserve positional bridge reads in WASM. Python requires named maps.
        ReadKind::BridgeStatus => decode_as::<core_sdk::query_v2::BridgeStatus>(bytes),
        ReadKind::BridgeRegistry => decode_as::<core_sdk::query_v2::OperatorRegistry>(bytes),
        ReadKind::PendingWithdrawals => {
            decode_as::<core_sdk::query_v2::PendingWithdrawalPage>(bytes)
        }
        ReadKind::PendingDeposits => decode_as::<core_sdk::query_v2::PendingDepositPage>(bytes),
        ReadKind::BridgePayoutConfig => {
            decode_as::<Option<core_sdk::query_v2::BridgePayoutConfig>>(bytes)
        }
        ReadKind::AgreedDeposits => decode_as::<core_sdk::query_v2::QueuedDepositPage>(bytes),
        ReadKind::ParkedDeposits => decode_as::<core_sdk::query_v2::ParkedDepositPage>(bytes),
        ReadKind::AuthorizedAgents => {
            if !matches!(bytes.first(), Some(0x80..=0x8f | 0xde | 0xdf)) {
                return Err(JsError::new("authorized agents must be a MessagePack map"));
            }
            decode_as::<core_sdk::query::AuthorizedAgents>(bytes)
        }
        ReadKind::InsuranceFundDirectory => {
            if !matches!(bytes.first(), Some(0x80..=0x8f | 0xde | 0xdf)) {
                return Err(JsError::new(
                    "insurance fund directory must be a MessagePack map",
                ));
            }
            let view: core_sdk::query::InsuranceFundDirectory =
                rmp_serde::from_slice(bytes).map_err(|error| JsError::new(&error.to_string()))?;
            core_sdk::query::validate_insurance_fund_directory(&view).map_err(JsError::new)?;
            to_bigint_js(&view)
        }
        ReadKind::InsuranceFundState => {
            if !matches!(bytes.first(), Some(0x80..=0x8f | 0xde | 0xdf)) {
                return Err(JsError::new(
                    "insurance fund state must be a MessagePack map",
                ));
            }
            let view: core_sdk::query::InsuranceFundState =
                rmp_serde::from_slice(bytes).map_err(|error| JsError::new(&error.to_string()))?;
            core_sdk::query::validate_insurance_fund_state(&view).map_err(JsError::new)?;
            to_bigint_js(&view)
        }
    }
}

/// Decode resting orders bound to the requested owner using the shared wire type.
#[wasm_bindgen]
pub fn decode_open_orders(bytes: &[u8], owner: &[u8]) -> Result<JsValue, JsError> {
    let owner: &[u8; 20] = owner
        .try_into()
        .map_err(|_| JsError::new("owner must be exactly 20 bytes"))?;
    let orders = reads::decode_open_orders(bytes, owner).map_err(JsError::new)?;
    to_bigint_js(&orders)
}

/// Decode one order looked up by id (`/info` `orderStatus`): `null` when the
/// engine holds no such order, else the order, which must be `order_id`. Its
/// owner is not bound here.
#[wasm_bindgen]
pub fn decode_order_status(bytes: &[u8], order_id: u64) -> Result<JsValue, JsError> {
    match reads::decode_order_status(bytes, order_id).map_err(JsError::new)? {
        Some(order) => to_bigint_js(&order),
        None => Ok(JsValue::NULL),
    }
}

/// Decode the market listing row by row: the rows that decode, each one's
/// field count, and the rows that do not (index, market id, field count,
/// error). A row that names no market, or one another row names, refuses the
/// whole listing, as does a payload that is not a list or fails the preflight.
#[wasm_bindgen]
pub fn decode_market_listing(bytes: &[u8]) -> Result<JsValue, JsError> {
    let listing = reads::decode_market_listing(bytes).map_err(|e| JsError::new(&e.to_string()))?;
    to_bigint_js(&listing)
}

/// Decode the events listing row by row: the events that decode and the rows
/// that do not (index, event id, field count, error). A row that names no
/// event, or one another row names, refuses the whole listing, as does a
/// payload that is not a list or fails the strict MessagePack preflight.
#[wasm_bindgen]
pub fn decode_event_listing(bytes: &[u8]) -> Result<JsValue, JsError> {
    let listing = reads::decode_event_listing(bytes).map_err(|e| JsError::new(&e.to_string()))?;
    to_bigint_js(&listing)
}

/// How many fields the pinned wire `MarketConfig` has: the record width the
/// listing decode reads (later fields are ignored, missing ones default).
#[wasm_bindgen]
pub fn market_config_fields() -> u32 {
    match MARKET_CONFIG {
        Shape::Record { width, .. } => u32::try_from(width).unwrap_or(u32::MAX),
        _ => 0,
    }
}

/// Decode a complete `GET /v1/markets-snapshot` HTTP body bound to
/// `chain_id`, via the core's `market_snapshot::decode_snapshot`.
#[wasm_bindgen]
pub fn decode_markets_snapshot(body: &[u8], chain_id: &[u8]) -> Result<JsValue, JsError> {
    let chain = core_sdk::market_snapshot::ChainBinding::new(arr32(chain_id, "chain_id")?)
        .ok_or_else(|| JsError::new("chain_id must name a chain, not the zero binding"))?;
    let snapshot = core_sdk::market_snapshot::decode_snapshot(body, chain).map_err(|e| {
        use core_sdk::market_snapshot::SnapshotError;
        JsError::new(match e {
            SnapshotError::WrongChain => "market snapshot: wrong chain",
            SnapshotError::Uncommitted => "market snapshot: uncommitted height",
            _ => "market snapshot: malformed complete response",
        })
    })?;
    to_bigint_js(&snapshot)
}

/// Decode a complete `GET /v2/markets-snapshot` HTTP body bound to
/// `chain_id`, via the core's `market_snapshot::decode_snapshot_view`.
#[wasm_bindgen]
pub fn decode_markets_snapshot_view(body: &[u8], chain_id: &[u8]) -> Result<JsValue, JsError> {
    let chain = core_sdk::market_snapshot::ChainBinding::new(arr32(chain_id, "chain_id")?)
        .ok_or_else(|| JsError::new("chain_id must name a chain, not the zero binding"))?;
    let snapshot = core_sdk::market_snapshot::decode_snapshot_view(body, chain).map_err(|e| {
        use core_sdk::market_snapshot::SnapshotError;
        JsError::new(match e {
            SnapshotError::WrongChain => "market snapshot: wrong chain",
            SnapshotError::Uncommitted => "market snapshot: uncommitted height",
            _ => "market snapshot: malformed complete response",
        })
    })?;
    to_bigint_js(&snapshot)
}

/// Build the deterministic signing message
/// (`DOMAIN_PREFIX || chain_id || action_type || seq_be || payload`).
#[wasm_bindgen]
pub fn signing_message(
    chain_id: &[u8],
    action_type: u8,
    seq: u64,
    payload: &[u8],
) -> Result<Vec<u8>, JsError> {
    let cid = arr32(chain_id, "chain_id")?;
    Ok(crypto::signing_message(&cid, action_type, seq, payload))
}

/// Strictly verify a detached Ed25519 signature on the exact bridge message bytes.
#[wasm_bindgen]
pub fn verify_raw_signature(public_key: &[u8], signature: &[u8], message: &[u8]) -> bool {
    core_sdk::signer::verify_raw_signature(public_key, signature, message)
}

/// Assemble a signed wire envelope from a pre-computed pubkey + signature.
#[wasm_bindgen]
pub fn encode_signed_tx(
    action_type: u8,
    payload: &[u8],
    seq: u64,
    pubkey: &[u8],
    signature: &[u8],
) -> Result<Vec<u8>, JsError> {
    let pk = arr32(pubkey, "pubkey")?;
    let sig = arr64(signature, "signature")?;
    codec::encode_signed_tx_raw(action_type, payload, seq, &pk, &sig).map_err(to_js)
}

/// Sign a pre-encoded payload with `secret_key` and assemble the signed wire
/// envelope — the whole value-bearing path in the authoritative core. The key
/// is used to build a deterministic Ed25519 signature and is not retained.
#[wasm_bindgen]
pub fn sign_and_encode(
    chain_id: &[u8],
    action_type: u8,
    payload: &[u8],
    seq: u64,
    secret_key: &[u8],
) -> Result<Vec<u8>, JsError> {
    registered::check_inline_signable(action_type).map_err(|e| JsError::new(&e.to_string()))?;
    let cid = arr32(chain_id, "chain_id")?;
    let sk = zeroize::Zeroizing::new(arr32(secret_key, "secret_key")?);
    let signing_key = ed25519_dalek::SigningKey::from_bytes(&sk);
    codec::sign_and_encode_payload(&cid, action_type, payload, seq, &signing_key).map_err(to_js)
}

fn scheme(byte: u8) -> Result<core_sdk::keys::Scheme, JsError> {
    core_sdk::keys::Scheme::try_from(byte).map_err(|e| JsError::new(&e.to_string()))
}

fn registered_key(scheme_byte: u8, seed: &[u8]) -> Result<registered::RegisteredKey, JsError> {
    let seed = zeroize::Zeroizing::new(arr32(seed, "seed")?);
    Ok(registered::RegisteredKey::from_seed(
        scheme(scheme_byte)?,
        &seed,
    ))
}

/// The public key a registered-key `seed` derives under `scheme`
/// (0x01 Ed25519, 0x02 ML-DSA-65, 0x03 FN-DSA-512).
#[wasm_bindgen]
pub fn registered_public_key(scheme: u8, seed: &[u8]) -> Result<Vec<u8>, JsError> {
    Ok(registered_key(scheme, seed)?
        .public_key()
        .as_bytes()
        .to_vec())
}

/// The 20-byte address of a registered `public_key`:
/// `scheme || keccak256(scheme || key)[..19]`.
#[wasm_bindgen]
pub fn registered_address(scheme_byte: u8, public_key: &[u8]) -> Result<Vec<u8>, JsError> {
    let key = core_sdk::keys::PublicKey::new(scheme(scheme_byte)?, public_key.to_vec())
        .map_err(|e| JsError::new(&e.to_string()))?;
    Ok(key.address().as_bytes().to_vec())
}

/// The bytes a registered key signs for a version 3 envelope.
#[wasm_bindgen]
pub fn registered_signing_message(
    chain_id: &[u8],
    action_type: u8,
    seq: u64,
    address: &[u8],
    payload: &[u8],
) -> Result<Vec<u8>, JsError> {
    let cid = arr32(chain_id, "chain_id")?;
    let address = owner_address(address)?;
    Ok(crypto::registered_signing_message(
        &cid,
        action_type,
        seq,
        &address,
        payload,
    ))
}

fn owner_address(bytes: &[u8]) -> Result<core_sdk::types::OwnerAddress, JsError> {
    let bytes: [u8; 20] = bytes
        .try_into()
        .map_err(|_| JsError::new("address must be exactly 20 bytes"))?;
    Ok(core_sdk::types::OwnerAddress::new(bytes))
}

/// Assemble a version 3 envelope from a pre-computed signature by the key
/// registered under `address`.
#[wasm_bindgen]
pub fn encode_registered_tx(
    action_type: u8,
    payload: &[u8],
    seq: u64,
    address: &[u8],
    signature: &[u8],
) -> Result<Vec<u8>, JsError> {
    let address = owner_address(address)?;
    let key_error = |e: core_sdk::keys::KeyError| JsError::new(&e.to_string());
    let signature =
        core_sdk::keys::KeySignature::new(address.scheme().map_err(key_error)?, signature.to_vec())
            .map_err(key_error)?;
    let signed = codec::RegisteredSignature::new(address, signature).map_err(key_error)?;
    codec::encode_registered_tx_raw(action_type, payload, seq, &signed).map_err(to_js)
}

/// Check a version 3 envelope's layout, address scheme and signature length.
#[wasm_bindgen]
pub fn check_registered_envelope(bytes: &[u8]) -> Result<(), JsError> {
    match codec::decode_tx_raw(bytes).map_err(to_js)?.signer {
        codec::TxSigner::Registered(_) => Ok(()),
        codec::TxSigner::InlineEd25519 { .. } => Err(JsError::new("expected a version 3 envelope")),
    }
}

/// Sign a pre-encoded payload with the registered key `seed` derives under
/// `scheme` and assemble the version 3 envelope. The key is not retained.
#[wasm_bindgen]
pub fn sign_and_encode_registered(
    chain_id: &[u8],
    action_type: u8,
    payload: &[u8],
    seq: u64,
    scheme: u8,
    seed: &[u8],
) -> Result<Vec<u8>, JsError> {
    let cid = arr32(chain_id, "chain_id")?;
    let key = registered_key(scheme, seed)?;
    registered::sign_and_encode_payload(&cid, action_type, payload, seq, &key)
        .map_err(|e| JsError::new(&e.to_string()))
}

/// Sign `message` as given with the registered key `seed` derives under
/// `scheme`: the account-stream challenge, which is not a transaction.
#[wasm_bindgen]
pub fn sign_registered_message(
    scheme: u8,
    seed: &[u8],
    message: &[u8],
) -> Result<Vec<u8>, JsError> {
    registered_key(scheme, seed)?
        .sign(message)
        .map(|signature| signature.as_bytes().to_vec())
        .map_err(|e| JsError::new(&e.to_string()))
}

/// Recompute the engine's §2.4 domain-separated admin-proposal content hash
/// (`PROOF_ADMIN_PROPOSAL_V1` preimage) in the authoritative core, so an
/// approving client can verify a proposal's `content_hash` locally instead of
/// trusting a server-supplied value. `action` is the serde map form
/// (`{ Variant: { snake_case_fields } }`), the same shape [`encode_payload`]
/// takes for the governance actions' `action` field.
#[wasm_bindgen]
#[allow(clippy::too_many_arguments)] // mirrors the core hash preimage, field for field
pub fn admin_proposal_content_hash(
    chain_id: &[u8],
    proposal_id: u64,
    registry_version: u64,
    threshold: u32,
    proposer: &[u8],
    created_height: u64,
    created_ms: u64,
    expiry_ms: u64,
    action: JsValue,
) -> Result<Vec<u8>, JsError> {
    let cid = arr32(chain_id, "chain_id")?;
    let proposer_arr: [u8; 20] = proposer
        .try_into()
        .map_err(|_| JsError::new("proposer must be exactly 20 bytes"))?;
    let action: governance::AdminAction = serde_wasm_bindgen::from_value(action)
        .map_err(|e| JsError::new(&format!("invalid AdminAction: {e}")))?;
    governance::admin_proposal_content_hash(
        &cid,
        governance::ProposalId(proposal_id),
        governance::RegistryVersion(registry_version),
        governance::SignatureThreshold(threshold),
        &governance::SignerAddress(proposer_arr),
        created_height,
        created_ms,
        expiry_ms,
        &action,
    )
    .map(|h| h.to_vec())
    .map_err(to_js)
}

/// Derive the 20-byte owner address from a 32-byte Ed25519 public key.
#[wasm_bindgen]
pub fn pubkey_to_owner(pubkey: &[u8]) -> Result<Vec<u8>, JsError> {
    let pk = arr32(pubkey, "pubkey")?;
    Ok(crypto::pubkey_to_owner(&pk).to_vec())
}

/// Hash a CometBFT chain-id string into the 32-byte signing binding.
#[wasm_bindgen]
pub fn chain_id_from_string(chain_id: &str) -> Vec<u8> {
    crypto::chain_id_from_string(chain_id).to_vec()
}

// --- bridge canonical custody payloads --------------------------------------
//
// The withdrawal authorization signs a fixed-layout payload from the wire
// contract's `bridge` module (`proof_wire::bridge`): a 221-byte
// `WithdrawalAuthorizationV1` whose SHA-256 the engine binds to the
// withdrawal. Calling its `encode()` makes the bytes the engine's by
// construction; `src/bridge.test.ts` pins the marshalling with frozen
// vectors. Bridge operators sign the messages `bridge_message_preimage`
// builds; no action carries receipt bytes.

use proof_trading_sdk::bridge::{
    DeploymentId, MicroUsdc, ProofOwner, RegistryEpoch, RustCrypto, Slot, SolanaPubkey,
    TxSignature, UnixSeconds, VaultTier, WithdrawalAuthorizationV1, WithdrawalId,
};
use proof_trading_sdk::bridge_votes::{
    strict_bytes, BridgeBinding, BridgeMessage, DepositObservation, PayoutIdentity,
};
use serde::Deserialize;

fn arr20(bytes: &[u8], what: &str) -> Result<[u8; 20], JsError> {
    bytes
        .try_into()
        .map_err(|_| JsError::new(&format!("{what} must be exactly 20 bytes")))
}

/// Fail closed on an unknown enum wire byte — a payload that decodes nowhere
/// must not encode here.
fn vault_tier(wire: u8) -> Result<VaultTier, JsError> {
    VaultTier::from_wire(wire).map_err(|e| JsError::new(&format!("vaultTier: {e:?}")))
}

/// JS-side field names (camelCase) so an error names the field the caller
/// wrote, not the Rust ident.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WithdrawalAuthorizationInput {
    deployment_id: Vec<u8>,
    vault_tier: u8,
    withdrawal_id: u64,
    proof_owner: Vec<u8>,
    destination_owner: Vec<u8>,
    destination_token_acct: Vec<u8>,
    amount_micro_usdc: u64,
    fee_micro_usdc: u64,
    engine_height: u64,
    signer_epoch: u64,
    not_before_slot: u64,
    expires_at_slot: u64,
    not_before_unix_seconds: i64,
    expires_at_unix_seconds: i64,
}

impl TryFrom<WithdrawalAuthorizationInput> for WithdrawalAuthorizationV1 {
    type Error = JsError;

    fn try_from(i: WithdrawalAuthorizationInput) -> Result<Self, Self::Error> {
        Ok(Self {
            deployment_id: DeploymentId::new(arr32(&i.deployment_id, "deploymentId")?),
            vault_tier: vault_tier(i.vault_tier)?,
            withdrawal_id: WithdrawalId::new(i.withdrawal_id),
            proof_owner: ProofOwner::new(arr20(&i.proof_owner, "proofOwner")?),
            destination_owner: SolanaPubkey::new(arr32(&i.destination_owner, "destinationOwner")?),
            destination_token_acct: SolanaPubkey::new(arr32(
                &i.destination_token_acct,
                "destinationTokenAcct",
            )?),
            amount_micro_usdc: MicroUsdc::new(i.amount_micro_usdc),
            fee_micro_usdc: MicroUsdc::new(i.fee_micro_usdc),
            engine_height: i.engine_height,
            signer_epoch: RegistryEpoch::new(i.signer_epoch),
            not_before_slot: Slot::new(i.not_before_slot),
            expires_at_slot: Slot::new(i.expires_at_slot),
            not_before_unix_seconds: UnixSeconds::new(i.not_before_unix_seconds),
            expires_at_unix_seconds: UnixSeconds::new(i.expires_at_unix_seconds),
        })
    }
}

/// The canonical 221-byte `WithdrawalAuthorizationV1` — byte-for-byte
/// the wire contract's `encode()`. `fields` is a JS object with the camelCase
/// field names of the TS `WithdrawalAuthorizationV1` interface.
#[wasm_bindgen]
pub fn encode_withdrawal_authorization(fields: JsValue) -> Result<Vec<u8>, JsError> {
    let input: WithdrawalAuthorizationInput = serde_wasm_bindgen::from_value(fields)?;
    let auth = WithdrawalAuthorizationV1::try_from(input)?;
    Ok(auth.encode().to_vec())
}

/// `SHA256(canonical bytes)` — the authorization identity the engine binds
/// to a withdrawal. Same input shape as [`encode_withdrawal_authorization`].
#[wasm_bindgen]
pub fn withdrawal_authorization_digest(fields: JsValue) -> Result<Vec<u8>, JsError> {
    let input: WithdrawalAuthorizationInput = serde_wasm_bindgen::from_value(fields)?;
    let auth = WithdrawalAuthorizationV1::try_from(input)?;
    Ok(auth.digest::<RustCrypto>().to_vec())
}

/// The deposit instruction locator as JS writes it.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DepositLocatorInput {
    top_index: u16,
    #[serde(default)]
    inner_index: Option<u16>,
}

/// One bridge-operator message, tagged by `kind`, with the camelCase field
/// names of the TS `BridgeMessageFields` type. Byte fields take only a
/// `Uint8Array`, and an unknown field is refused, so a misspelled optional
/// field cannot change what is signed.
#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum BridgeMessageInput {
    WithdrawalPaid {
        withdrawal_id: u64,
        #[serde(deserialize_with = "strict_bytes::deserialize")]
        vault: Vec<u8>,
        squads_transaction_index: u32,
        #[serde(deserialize_with = "strict_bytes::deserialize")]
        deployment_id: Vec<u8>,
        #[serde(deserialize_with = "strict_bytes::deserialize")]
        chain_id: Vec<u8>,
        registry_epoch: u64,
        signed_at_ms: u64,
    },
    WithdrawalPayoutDead {
        withdrawal_id: u64,
        #[serde(deserialize_with = "strict_bytes::deserialize")]
        vault: Vec<u8>,
        squads_transaction_index: u32,
        #[serde(deserialize_with = "strict_bytes::deserialize")]
        deployment_id: Vec<u8>,
        #[serde(deserialize_with = "strict_bytes::deserialize")]
        chain_id: Vec<u8>,
        registry_epoch: u64,
        signed_at_ms: u64,
    },
    PayoutRecord {
        withdrawal_id: u64,
        #[serde(deserialize_with = "strict_bytes::deserialize")]
        vault: Vec<u8>,
        squads_transaction_index: u32,
        #[serde(deserialize_with = "strict_bytes::deserialize")]
        deployment_id: Vec<u8>,
        #[serde(deserialize_with = "strict_bytes::deserialize")]
        chain_id: Vec<u8>,
        registry_epoch: u64,
        signed_at_ms: u64,
    },
    Deposit {
        #[serde(deserialize_with = "strict_bytes::deserialize")]
        owner: Vec<u8>,
        amount_micro_usdc: u64,
        #[serde(deserialize_with = "strict_bytes::deserialize")]
        solana_tx_sig: Vec<u8>,
        #[serde(default)]
        locator: Option<DepositLocatorInput>,
        #[serde(deserialize_with = "strict_bytes::deserialize")]
        deployment_id: Vec<u8>,
        #[serde(deserialize_with = "strict_bytes::deserialize")]
        chain_id: Vec<u8>,
        registry_epoch: u64,
        signed_at_ms: u64,
    },
    PauseBridge {
        #[serde(deserialize_with = "strict_bytes::deserialize")]
        deployment_id: Vec<u8>,
        #[serde(deserialize_with = "strict_bytes::deserialize")]
        chain_id: Vec<u8>,
        registry_epoch: u64,
        signed_at_ms: u64,
    },
}

fn bridge_binding(
    deployment_id: &[u8],
    chain_id: &[u8],
    registry_epoch: u64,
    signed_at_ms: u64,
) -> Result<BridgeBinding, JsError> {
    Ok(BridgeBinding {
        deployment_id: DeploymentId::new(arr32(deployment_id, "deploymentId")?),
        chain_id: arr32(chain_id, "chainId")?,
        registry_epoch: RegistryEpoch::new(registry_epoch),
        signed_at_ms,
    })
}

fn payout_identity(
    withdrawal_id: u64,
    vault: &[u8],
    squads_transaction_index: u32,
) -> Result<PayoutIdentity, JsError> {
    Ok(PayoutIdentity {
        withdrawal_id: WithdrawalId::new(withdrawal_id),
        vault: SolanaPubkey::new(arr32(vault, "vault")?),
        squads_transaction_index,
    })
}

impl BridgeMessageInput {
    /// Length-check every field and build the core's message.
    fn into_message(self) -> Result<BridgeMessage, JsError> {
        Ok(match self {
            Self::WithdrawalPaid {
                withdrawal_id,
                vault,
                squads_transaction_index,
                deployment_id,
                chain_id,
                registry_epoch,
                signed_at_ms,
            } => BridgeMessage::WithdrawalPaid {
                payout: payout_identity(withdrawal_id, &vault, squads_transaction_index)?,
                binding: bridge_binding(&deployment_id, &chain_id, registry_epoch, signed_at_ms)?,
            },
            Self::WithdrawalPayoutDead {
                withdrawal_id,
                vault,
                squads_transaction_index,
                deployment_id,
                chain_id,
                registry_epoch,
                signed_at_ms,
            } => BridgeMessage::WithdrawalPayoutDead {
                payout: payout_identity(withdrawal_id, &vault, squads_transaction_index)?,
                binding: bridge_binding(&deployment_id, &chain_id, registry_epoch, signed_at_ms)?,
            },
            Self::PayoutRecord {
                withdrawal_id,
                vault,
                squads_transaction_index,
                deployment_id,
                chain_id,
                registry_epoch,
                signed_at_ms,
            } => BridgeMessage::PayoutRecord {
                payout: payout_identity(withdrawal_id, &vault, squads_transaction_index)?,
                binding: bridge_binding(&deployment_id, &chain_id, registry_epoch, signed_at_ms)?,
            },
            Self::Deposit {
                owner,
                amount_micro_usdc,
                solana_tx_sig,
                locator,
                deployment_id,
                chain_id,
                registry_epoch,
                signed_at_ms,
            } => BridgeMessage::Deposit {
                deposit: DepositObservation {
                    owner: ProofOwner::new(arr20(&owner, "owner")?),
                    amount: MicroUsdc::new(amount_micro_usdc),
                    solana_tx_sig: TxSignature::new(arr64(&solana_tx_sig, "solanaTxSig")?),
                    locator: locator
                        .map(|l| DepositObservation::checked_locator(l.top_index, l.inner_index))
                        .transpose()
                        .map_err(JsError::new)?,
                },
                binding: bridge_binding(&deployment_id, &chain_id, registry_epoch, signed_at_ms)?,
            },
            Self::PauseBridge {
                deployment_id,
                chain_id,
                registry_epoch,
                signed_at_ms,
            } => BridgeMessage::PauseBridge {
                binding: bridge_binding(&deployment_id, &chain_id, registry_epoch, signed_at_ms)?,
            },
        })
    }
}

/// The canonical bytes a bridge operator signs for one message: the wire
/// contract's `vote_message` / `record_message`, the bytes the engine
/// verifies. Every byte field is length-checked before the preimage is built.
#[wasm_bindgen]
pub fn bridge_message_preimage(fields: JsValue) -> Result<Vec<u8>, JsError> {
    let input: BridgeMessageInput = serde_wasm_bindgen::from_value(fields)?;
    Ok(input.into_message()?.preimage())
}
