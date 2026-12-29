extern crate proof_trading_sdk as core_sdk;

use core_sdk::codec;
use core_sdk::crypto;
use core_sdk::governance;
use core_sdk::market_snapshot;
use core_sdk::types::ExecError;

use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use pyo3::types::{PyBytes, PyDict, PyList};

mod account_auth;
mod bridge_message;
mod callback_signer;
#[cfg(feature = "pkcs11")]
mod pkcs11;

/// `RegisterKey` only goes in a version 3 envelope, signed by its own key.
fn check_inline_signable(action_type: u8) -> PyResult<()> {
    core_sdk::registered::check_inline_signable(action_type)
        .map_err(|e| PyValueError::new_err(e.to_string()))
}

fn map_err(e: ExecError) -> PyErr {
    PyValueError::new_err(format!("{e:?}"))
}

pyo3::create_exception!(_native, FinalizedBindingError, PyValueError);
pyo3::create_exception!(_native, FinalizedLimitError, PyValueError);

fn map_read_err(e: core_sdk::finalized_account_reads::ReadError) -> PyErr {
    match e.kind {
        core_sdk::finalized_account_reads::ReadErrorKind::Binding => {
            FinalizedBindingError::new_err(e.message)
        }
        core_sdk::finalized_account_reads::ReadErrorKind::Malformed => {
            PyValueError::new_err(e.message)
        }
    }
}

fn map_pythonize_err(e: pythonize::PythonizeError) -> PyErr {
    PyValueError::new_err(e.to_string())
}

/// Map a signing-backend failure to a Python exception, without leaking any
/// key material into the message.
fn map_signer_err(e: core_sdk::SignerError) -> PyErr {
    PyValueError::new_err(e.to_string())
}

/// The canonical bytes a bridge operator signs for one message, from a dict
/// tagged by `kind` (`withdrawal_paid`, `withdrawal_payout_dead`,
/// `payout_record`, `deposit`, `pause_bridge`). Raises naming the field on a
/// wrong-width input.
#[pyfunction]
fn bridge_message_preimage<'py>(
    py: Python<'py>,
    fields: &Bound<'py, PyAny>,
) -> PyResult<Bound<'py, PyBytes>> {
    Ok(PyBytes::new(
        py,
        &bridge_message::from_py(fields)?.preimage(),
    ))
}

/// Opaque signing handle returned to Python. Exposes the public key, derived
/// owner, and a sign-and-encode operation — but **never** the secret bytes.
///
/// Holds a boxed [`core_sdk::Signer`] so every custody backend shares one type:
/// a [`core_sdk::LocalSigner`] (key in Rust memory, zeroized on drop) or an
/// HSM-backed signer (key stays on the device). Either way the secret never
/// crosses into Python's heap — the point of the FD/HSM design.
#[pyclass(name = "SigningHandle", module = "proof_trading_sdk._native", frozen)]
struct SigningHandle {
    signer: Box<dyn core_sdk::Signer>,
}

#[pymethods]
impl SigningHandle {
    /// The 32-byte Ed25519 public key (safe to expose).
    #[getter]
    fn public_key<'py>(&self, py: Python<'py>) -> Bound<'py, PyBytes> {
        PyBytes::new(py, &self.signer.public_key())
    }

    /// The 20-byte owner address derived from the public key.
    #[getter]
    fn owner<'py>(&self, py: Python<'py>) -> Bound<'py, PyBytes> {
        let owner = crypto::pubkey_to_owner(&self.signer.public_key());
        PyBytes::new(py, &owner)
    }

    /// Sign this owner's account-stream authentication without exporting the key.
    #[pyo3(signature = (chain_id, timestamp_ms, after_id=0))]
    fn sign_account_ws_auth<'py>(
        &self,
        py: Python<'py>,
        chain_id: &[u8],
        timestamp_ms: u64,
        after_id: i64,
    ) -> PyResult<Bound<'py, PyBytes>> {
        let signature = account_auth::sign(self.signer.as_ref(), chain_id, timestamp_ms, after_id)?;
        Ok(PyBytes::new(py, &signature))
    }

    /// Sign an action payload and encode it as a wire-ready envelope.
    ///
    /// The signature is produced inside the signer (Rust for a local key, the
    /// device for an HSM); the key never reaches Python. Equivalent in output
    /// to the free `sign_and_encode`, but with no secret-key argument.
    fn sign_and_encode<'py>(
        &self,
        py: Python<'py>,
        chain_id: &[u8],
        action_type: u8,
        action_payload: &[u8],
        seq: u64,
    ) -> PyResult<Bound<'py, PyBytes>> {
        check_inline_signable(action_type)?;
        let chain_id_arr: [u8; 32] = chain_id
            .try_into()
            .map_err(|_| PyValueError::new_err("chain_id must be exactly 32 bytes"))?;
        let msg = crypto::signing_message(&chain_id_arr, action_type, seq, action_payload);
        let signature = self.signer.try_sign(&msg).map_err(map_signer_err)?;
        let pubkey = self.signer.public_key();
        let encoded =
            codec::encode_signed_tx_raw(action_type, action_payload, seq, &pubkey, &signature)
                .map_err(map_err)?;
        Ok(PyBytes::new(py, &encoded))
    }

    /// Sign one bridge-operator message (a vote, payout record or pause
    /// vote) without exposing the key. `fields` is a dict tagged by `kind`;
    /// the preimage is built and length-checked in Rust, so the handle signs
    /// only a well-formed bridge message, never arbitrary bytes.
    fn sign_bridge_message<'py>(
        &self,
        py: Python<'py>,
        fields: &Bound<'py, PyAny>,
    ) -> PyResult<Bound<'py, PyBytes>> {
        let message = bridge_message::from_py(fields)?;
        let signature = message.sign(self.signer.as_ref()).map_err(map_signer_err)?;
        Ok(PyBytes::new(py, signature.as_bytes()))
    }

    /// Redacted repr — never leak key material via `str()`/logging.
    fn __repr__(&self) -> String {
        let mut pk = String::with_capacity(64);
        for b in self.signer.public_key() {
            pk.push_str(&format!("{b:02x}"));
        }
        format!("SigningHandle(public_key=0x{pk}, secret=<redacted>)")
    }
}

/// Sign an action and encode it as a wire-ready MessagePack envelope.
#[pyfunction]
fn sign_and_encode<'py>(
    py: Python<'py>,
    chain_id: &[u8],
    action_type: u8,
    action_payload: &[u8],
    seq: u64,
    secret_key: &[u8],
) -> PyResult<Bound<'py, PyBytes>> {
    check_inline_signable(action_type)?;
    let chain_id_arr: [u8; 32] = chain_id
        .try_into()
        .map_err(|_| PyValueError::new_err("chain_id must be exactly 32 bytes"))?;
    let sk_bytes: zeroize::Zeroizing<[u8; 32]> = zeroize::Zeroizing::new(
        secret_key
            .try_into()
            .map_err(|_| PyValueError::new_err("secret_key must be exactly 32 bytes"))?,
    );
    let signing_key = ed25519_dalek::SigningKey::from_bytes(&sk_bytes);

    let encoded = codec::sign_and_encode_payload(
        &chain_id_arr,
        action_type,
        action_payload,
        seq,
        &signing_key,
    )
    .map_err(map_err)?;

    Ok(PyBytes::new(py, &encoded))
}

fn registered_key(scheme: u8, seed: &[u8]) -> PyResult<core_sdk::registered::RegisteredKey> {
    let scheme = core_sdk::keys::Scheme::try_from(scheme)
        .map_err(|e| PyValueError::new_err(e.to_string()))?;
    let seed: zeroize::Zeroizing<[u8; 32]> = zeroize::Zeroizing::new(
        seed.try_into()
            .map_err(|_| PyValueError::new_err("seed must be exactly 32 bytes"))?,
    );
    Ok(core_sdk::registered::RegisteredKey::from_seed(
        scheme, &seed,
    ))
}

/// The public key a registered-key seed derives under `scheme`
/// (0x01 Ed25519, 0x02 ML-DSA-65).
#[pyfunction]
fn registered_public_key<'py>(
    py: Python<'py>,
    scheme: u8,
    seed: &[u8],
) -> PyResult<Bound<'py, PyBytes>> {
    let key = registered_key(scheme, seed)?.public_key();
    Ok(PyBytes::new(py, key.as_bytes()))
}

/// The 20-byte address a registered `public_key` signs for:
/// `scheme || keccak256(scheme || key)[..19]`.
#[pyfunction]
fn registered_address<'py>(
    py: Python<'py>,
    scheme: u8,
    public_key: &[u8],
) -> PyResult<Bound<'py, PyBytes>> {
    let scheme = core_sdk::keys::Scheme::try_from(scheme)
        .map_err(|e| PyValueError::new_err(e.to_string()))?;
    let key = core_sdk::keys::PublicKey::new(scheme, public_key.to_vec())
        .map_err(|e| PyValueError::new_err(e.to_string()))?;
    Ok(PyBytes::new(py, key.address().as_bytes()))
}

/// Sign a pre-encoded payload with a registered key and encode the version 3
/// envelope `[3, action_type, seq, address, payload, signature]`.
#[pyfunction]
fn sign_and_encode_registered<'py>(
    py: Python<'py>,
    chain_id: &[u8],
    action_type: u8,
    action_payload: &[u8],
    seq: u64,
    scheme: u8,
    seed: &[u8],
) -> PyResult<Bound<'py, PyBytes>> {
    let chain_id: [u8; 32] = chain_id
        .try_into()
        .map_err(|_| PyValueError::new_err("chain_id must be exactly 32 bytes"))?;
    let key = registered_key(scheme, seed)?;
    let encoded = core_sdk::registered::sign_and_encode_payload(
        &chain_id,
        action_type,
        action_payload,
        seq,
        &key,
    )
    .map_err(|e| PyValueError::new_err(e.to_string()))?;
    Ok(PyBytes::new(py, &encoded))
}

/// Sign the gateway's account-stream challenge with a registered key, for
/// the account at its address.
#[pyfunction]
#[pyo3(signature = (chain_id, timestamp_ms, scheme, seed, after_id=0))]
fn sign_registered_account_ws_auth<'py>(
    py: Python<'py>,
    chain_id: &[u8],
    timestamp_ms: u64,
    scheme: u8,
    seed: &[u8],
    after_id: i64,
) -> PyResult<Bound<'py, PyBytes>> {
    let key = registered_key(scheme, seed)?;
    let message =
        account_auth::owner_message(chain_id, key.address().as_bytes(), timestamp_ms, after_id)?;
    let signature = key
        .sign(&message)
        .map_err(|e| PyValueError::new_err(e.to_string()))?;
    Ok(PyBytes::new(py, signature.as_bytes()))
}

/// Sign the gateway's owner-bound account-stream challenge.
#[pyfunction]
#[pyo3(signature = (chain_id, timestamp_ms, secret_key, after_id=0))]
fn sign_account_ws_auth<'py>(
    py: Python<'py>,
    chain_id: &[u8],
    timestamp_ms: u64,
    secret_key: &[u8],
    after_id: i64,
) -> PyResult<Bound<'py, PyBytes>> {
    let seed = zeroize::Zeroizing::new(
        <[u8; 32]>::try_from(secret_key)
            .map_err(|_| PyValueError::new_err("secret_key must be exactly 32 bytes"))?,
    );
    let signer = core_sdk::LocalSigner::from_bytes(&seed);
    let signature = account_auth::sign(&signer, chain_id, timestamp_ms, after_id)?;
    Ok(PyBytes::new(py, &signature))
}

/// Encode a pre-signed action into a wire envelope.
#[pyfunction]
fn encode_signed_tx<'py>(
    py: Python<'py>,
    action_type: u8,
    action_payload: &[u8],
    seq: u64,
    pubkey: &[u8],
    signature: &[u8],
) -> PyResult<Bound<'py, PyBytes>> {
    let pk: [u8; 32] = pubkey
        .try_into()
        .map_err(|_| PyValueError::new_err("pubkey must be exactly 32 bytes"))?;
    let sig: [u8; 64] = signature
        .try_into()
        .map_err(|_| PyValueError::new_err("signature must be exactly 64 bytes"))?;

    let encoded = codec::encode_signed_tx_raw(action_type, action_payload, seq, &pk, &sig)
        .map_err(map_err)?;

    Ok(PyBytes::new(py, &encoded))
}

/// Encode a structured action payload into wire MessagePack bytes via the
/// shared Rust codec.
///
/// `fields` is a native Python object (a dict keyed by the action's
/// snake_case field names, or any object `pythonize` can deserialize). It is
/// deserialized into the typed payload struct selected by `action_type`, then
/// encoded by the *same* `rmp-serde` path the engine uses — so field order,
/// enum-as-string, byte-array, and integer-width encoding are authoritative
/// and identical across every binding. Byte fields accept Python `bytes`
/// directly (the `wire` newtypes handle both `bytes` and seq-of-u8).
///
/// The returned bytes are the `action_payload` argument for
/// [`sign_and_encode`].
///
/// A market creation (direct, or proposed or approved through governance,
/// alone or in an admin `Batch`) whose ticker breaks the ticker rule raises
/// `ValueError` with the engine's refusal text; see `core_sdk::ticker`.
#[pyfunction]
fn encode_action<'py>(
    py: Python<'py>,
    action_type: u8,
    fields: &Bound<'py, PyAny>,
) -> PyResult<Bound<'py, PyBytes>> {
    require_supported_action(action_type)?;
    let mut de = pythonize::Depythonizer::from_object(fields);
    let payload = codec::encode_payload_dyn(action_type, &mut de).map_err(map_err)?;
    core_sdk::ticker::check_payload_tickers(action_type, &payload)
        .map_err(|e| PyValueError::new_err(e.to_string()))?;
    Ok(PyBytes::new(py, &payload))
}

/// Decode raw MessagePack action-payload bytes into a native Python object
/// (a dict keyed by the action's field names), the inverse of
/// [`encode_action`]. The payload is parsed into the typed struct for
/// `action_type` and re-serialized through `pythonize`.
#[pyfunction]
fn decode_action<'py>(
    py: Python<'py>,
    action_type: u8,
    payload: &[u8],
) -> PyResult<Bound<'py, PyAny>> {
    require_supported_action(action_type)?;
    let pythonizer = pythonize::Pythonizer::new(py);
    codec::decode_payload_dyn(action_type, payload, pythonizer).map_err(map_err)
}

/// Decode a wire envelope into its components.
#[pyfunction]
fn decode_tx<'py>(py: Python<'py>, tx_bytes: &[u8]) -> PyResult<Bound<'py, PyDict>> {
    // One envelope and nothing after it: trailing bytes would give one action two hashes.
    core_sdk::msgpack::reject_floats(tx_bytes)
        .map_err(|e| PyValueError::new_err(format!("DecodeError(\"{e}\")")))?;
    let decoded = codec::decode_tx_raw(tx_bytes).map_err(map_err)?;

    let dict = PyDict::new(py);
    dict.set_item("version", decoded.version)?;
    dict.set_item("action_type", decoded.action_type)?;
    dict.set_item("seq", decoded.seq)?;
    dict.set_item("payload", PyBytes::new(py, &decoded.payload))?;
    match &decoded.signer {
        codec::TxSigner::InlineEd25519 { pubkey, signature } => {
            dict.set_item("pubkey", PyBytes::new(py, pubkey))?;
            dict.set_item("signature", PyBytes::new(py, signature))?;
        }
        // Version 3: the key is registered under the address, not carried.
        codec::TxSigner::Registered(signed) => {
            dict.set_item("address", PyBytes::new(py, signed.address().as_bytes()))?;
            dict.set_item("signature", PyBytes::new(py, signed.signature().as_bytes()))?;
        }
    }
    Ok(dict)
}

/// Decode a complete `GET /v1/markets-snapshot` response body bound to
/// `chain_id`, with the core decoder's refusal rules: any fault refuses the
/// whole read, and nothing partial is returned.
#[pyfunction]
fn decode_markets_snapshot<'py>(
    py: Python<'py>,
    body: &[u8],
    chain_id: &[u8],
) -> PyResult<Bound<'py, PyDict>> {
    let chain_id: [u8; 32] = chain_id
        .try_into()
        .map_err(|_| PyValueError::new_err("chain_id must be exactly 32 bytes"))?;
    let chain = market_snapshot::ChainBinding::new(chain_id)
        .ok_or_else(|| PyValueError::new_err("chain_id must name a chain, not the zero binding"))?;
    let snapshot = market_snapshot::decode_snapshot(body, chain).map_err(|e| match e {
        // A well-formed snapshot for another chain or an uncommitted height is a
        // binding refusal, not a malformed payload; keep that class typed.
        market_snapshot::SnapshotError::WrongChain
        | market_snapshot::SnapshotError::Uncommitted => {
            FinalizedBindingError::new_err(e.to_string())
        }
        _ => PyValueError::new_err(e.to_string()),
    })?;
    let dict = PyDict::new(py);
    dict.set_item("chain_id", PyBytes::new(py, &snapshot.chain_id))?;
    dict.set_item("height", snapshot.height)?;
    dict.set_item(
        "markets",
        pythonize::pythonize(py, &snapshot.markets).map_err(map_pythonize_err)?,
    )?;
    dict.set_item(
        "events",
        pythonize::pythonize(py, &snapshot.events).map_err(map_pythonize_err)?,
    )?;
    dict.set_item(
        "open_interest",
        pythonize::pythonize(py, &snapshot.open_interest).map_err(map_pythonize_err)?,
    )?;
    Ok(dict)
}

/// Decode map-encoded account valuation through the shared wire type.
#[pyfunction]
fn decode_account_view<'py>(py: Python<'py>, bytes: &[u8]) -> PyResult<Bound<'py, PyAny>> {
    let (view, orders_available) =
        core_sdk::query::decode_account_view_with_orders(bytes).map_err(PyValueError::new_err)?;
    let account = pythonize::pythonize(py, &view).map_err(map_pythonize_err)?;
    if !orders_available {
        account.cast::<PyDict>()?.del_item("orders")?;
    }
    Ok(account)
}

/// Decode the map-encoded version 2 financial read through the shared wire
/// `FinancialState`. Each account's `fee_override_seq` key is left out when
/// the node predates it, so `None` always means "never accepted".
#[pyfunction]
fn decode_financial_state<'py>(py: Python<'py>, bytes: &[u8]) -> PyResult<Bound<'py, PyAny>> {
    let (state, reported) =
        core_sdk::query::decode_financial_state(bytes).map_err(PyValueError::new_err)?;
    let value = pythonize::pythonize(py, &state).map_err(map_pythonize_err)?;
    if !reported {
        if let Some(accounts) = value.cast::<PyDict>()?.get_item("accounts")? {
            for account in accounts.try_iter()? {
                account?.cast::<PyDict>()?.del_item("fee_override_seq")?;
            }
        }
    }
    Ok(value)
}

/// Decode raw settled account facts through the shared wire AccountStateInfo.
#[pyfunction]
fn decode_account_state<'py>(
    py: Python<'py>,
    bytes: &[u8],
    owner: &[u8],
) -> PyResult<Bound<'py, PyAny>> {
    let owner: &[u8; 20] = owner
        .try_into()
        .map_err(|_| PyValueError::new_err("owner must be exactly 20 bytes"))?;
    let state = core_sdk::account_state::decode(bytes, owner).map_err(PyValueError::new_err)?;
    pythonize::pythonize(py, &state).map_err(map_pythonize_err)
}

#[pyfunction]
fn decode_finalized_account<'py>(
    py: Python<'py>,
    bytes: &[u8],
    owner: &[u8],
) -> PyResult<Bound<'py, PyAny>> {
    let owner: &[u8; 20] = owner
        .try_into()
        .map_err(|_| PyValueError::new_err("owner must be 20 bytes"))?;
    let value = core_sdk::finalized_account_reads::account(bytes, owner).map_err(map_read_err)?;
    pythonize::pythonize(py, &value).map_err(map_pythonize_err)
}
#[pyfunction]
fn decode_finalized_agent_authorization(bytes: &[u8]) -> PyResult<bool> {
    core_sdk::finalized_account_reads::agent_authorization(bytes).map_err(PyValueError::new_err)
}
#[pyfunction]
fn decode_finalized_recent_nonces(bytes: &[u8]) -> PyResult<Vec<u64>> {
    core_sdk::finalized_account_reads::recent_nonces(bytes).map_err(PyValueError::new_err)
}
#[pyfunction]
fn decode_finalized_open_orders<'py>(
    py: Python<'py>,
    bytes: &[u8],
    owner: &[u8],
    limit: usize,
) -> PyResult<Bound<'py, PyAny>> {
    let owner: &[u8; 20] = owner
        .try_into()
        .map_err(|_| PyValueError::new_err("owner must be 20 bytes"))?;
    let value = core_sdk::finalized_account_reads::open_orders(bytes, owner, limit)
        .map_err(map_read_err)?;
    pythonize::pythonize(py, &value).map_err(map_pythonize_err)
}

#[pyfunction]
fn decode_authorities<'py>(py: Python<'py>, bytes: &[u8]) -> PyResult<Bound<'py, PyAny>> {
    let value =
        core_sdk::governance_reads::decode_authorities(bytes).map_err(PyValueError::new_err)?;
    pythonize::pythonize(py, &value).map_err(map_pythonize_err)
}

#[pyfunction]
fn decode_liquidation_config<'py>(py: Python<'py>, bytes: &[u8]) -> PyResult<Bound<'py, PyAny>> {
    let value = core_sdk::governance_reads::decode_liquidation_config(bytes)
        .map_err(PyValueError::new_err)?;
    pythonize::pythonize(py, &value).map_err(map_pythonize_err)
}

#[pyfunction]
fn decode_finalized_orderbook<'py>(
    py: Python<'py>,
    bytes: &[u8],
    depth: usize,
) -> PyResult<Bound<'py, PyAny>> {
    use core_sdk::finalized_orderbook::OrderbookErrorKind;
    let book = core_sdk::finalized_orderbook::decode(bytes, depth).map_err(|e| match e.kind() {
        OrderbookErrorKind::Limit => FinalizedLimitError::new_err(e.to_string()),
        OrderbookErrorKind::Malformed => PyValueError::new_err(e.to_string()),
    })?;
    pythonize::pythonize(py, &book).map_err(map_pythonize_err)
}

/// Strict, type-preserving MessagePack preflight for gateway read payloads.
///
/// Rejects the float families that Python would otherwise keep distinct from a
/// wire integer — so `int(...)` coercions cannot truncate one — along with
/// extensions, non-UTF-8 strings, duplicate map keys, over-deep nesting and
/// trailing bytes. See `proof_trading_sdk::msgpack`.
#[pyfunction]
fn reject_floats(bytes: &[u8]) -> PyResult<()> {
    core_sdk::msgpack::reject_floats(bytes).map_err(|e| PyValueError::new_err(e.to_string()))
}

/// Decode owner-bound resting orders with the shared proof-wire DTO.
#[pyfunction]
fn decode_open_orders<'py>(
    py: Python<'py>,
    bytes: &[u8],
    owner: &[u8],
) -> PyResult<Bound<'py, PyAny>> {
    let owner: [u8; 20] = owner
        .try_into()
        .map_err(|_| PyValueError::new_err("owner must be exactly 20 bytes"))?;
    let orders =
        core_sdk::reads::decode_open_orders(bytes, &owner).map_err(PyValueError::new_err)?;
    pythonize::pythonize(py, &orders).map_err(map_pythonize_err)
}

/// Derive a 20-byte owner address from a 32-byte Ed25519 public key.
#[pyfunction]
fn pubkey_to_owner<'py>(py: Python<'py>, pubkey: &[u8]) -> PyResult<Bound<'py, PyBytes>> {
    let pk: [u8; 32] = pubkey
        .try_into()
        .map_err(|_| PyValueError::new_err("pubkey must be exactly 32 bytes"))?;
    let owner = crypto::pubkey_to_owner(&pk);
    Ok(PyBytes::new(py, &owner))
}

/// Verify an Ed25519 signature over the canonical signing message.
#[pyfunction]
fn verify_signature(
    chain_id: &[u8],
    pubkey: &[u8],
    signature: &[u8],
    action_type: u8,
    seq: u64,
    payload: &[u8],
) -> PyResult<bool> {
    let chain_id_arr: [u8; 32] = chain_id
        .try_into()
        .map_err(|_| PyValueError::new_err("chain_id must be exactly 32 bytes"))?;
    let pk: [u8; 32] = pubkey
        .try_into()
        .map_err(|_| PyValueError::new_err("pubkey must be exactly 32 bytes"))?;
    let sig: [u8; 64] = signature
        .try_into()
        .map_err(|_| PyValueError::new_err("signature must be exactly 64 bytes"))?;

    match crypto::verify_signature(&chain_id_arr, &pk, &sig, action_type, seq, payload) {
        Ok(()) => Ok(true),
        Err(_) => Ok(false),
    }
}

/// Hash a CometBFT chain_id string into 32 bytes (Keccak-256).
#[pyfunction]
fn chain_id_from_string<'py>(py: Python<'py>, chain_id: &str) -> PyResult<Bound<'py, PyBytes>> {
    let result = crypto::chain_id_from_string(chain_id);
    Ok(PyBytes::new(py, &result))
}

/// Generate a new Ed25519 keypair, optionally from a 32-byte seed.
#[pyfunction]
#[pyo3(signature = (seed=None))]
fn generate_keypair<'py>(py: Python<'py>, seed: Option<&[u8]>) -> PyResult<Bound<'py, PyDict>> {
    let signing_key: ed25519_dalek::SigningKey = match seed {
        Some(s) => {
            let arr: [u8; 32] = s
                .try_into()
                .map_err(|_| PyValueError::new_err("seed must be exactly 32 bytes"))?;
            ed25519_dalek::SigningKey::from_bytes(&arr)
        }
        None => {
            let mut rng = rand_core::OsRng;
            ed25519_dalek::SigningKey::generate(&mut rng)
        }
    };
    let vk = signing_key.verifying_key();

    let dict = PyDict::new(py);
    dict.set_item("secret_key", PyBytes::new(py, signing_key.as_bytes()))?;
    dict.set_item("public_key", PyBytes::new(py, &vk.to_bytes()))?;
    Ok(dict)
}

/// Load a signing key from a file descriptor into an opaque [`SigningHandle`].
///
/// Reads exactly 32 key bytes from `fd`, builds the in-process signing key, and
/// **immediately zeroizes the read buffer**. The key is sealed inside the
/// returned handle (a Rust-owned, zeroize-on-drop `SigningKey`) and is *never*
/// copied onto Python's heap — callers sign through `handle.sign_and_encode(…)`
/// and can read only the public key / owner. This is the FD-isolation design
/// the spec requires; returning the raw `secret_key` to Python would defeat it.
#[pyfunction]
fn load_key_from_fd(fd: i32) -> PyResult<SigningHandle> {
    use std::io::Read;
    use std::os::fd::BorrowedFd;

    if fd < 0 {
        return Err(PyValueError::new_err(
            "fd must be a non-negative file descriptor",
        ));
    }
    // The caller owns `fd`: read through a duplicate so dropping ours leaves theirs open.
    // SAFETY: the borrow lives only for the `try_clone_to_owned` call, during which
    // the caller holds `fd` open; a closed or invalid fd fails the dup with EBADF.
    let owned = unsafe { BorrowedFd::borrow_raw(fd) }
        .try_clone_to_owned()
        .map_err(|e| PyValueError::new_err(format!("invalid fd: {e}")))?;
    let mut buf = [0u8; 32];
    let mut file = std::fs::File::from(owned);
    file.read_exact(&mut buf)
        .map_err(|e| PyValueError::new_err(format!("failed to read key from fd: {e}")))?;

    let signer = core_sdk::LocalSigner::from_bytes(&buf);
    zeroize::Zeroize::zeroize(&mut buf);

    Ok(SigningHandle {
        signer: Box::new(signer),
    })
}

/// Bind to an Ed25519 signing key resident in a PKCS#11 token (HSM) and return
/// an opaque [`SigningHandle`].
///
/// The key never leaves the device: signing is performed inside the HSM. This
/// references a key that already exists in the token (by `key_label`); it does
/// not import or generate keys. `pin` is used only to log in and is not
/// retained by the handle.
///
/// Requires the crate's `pkcs11` feature (enabled by default). `module` is the
/// path to the vendor's PKCS#11 `.so`, loaded at runtime.
#[cfg(feature = "pkcs11")]
#[pyfunction]
fn load_key_from_pkcs11(
    module: &str,
    slot_id: u64,
    pin: &str,
    key_label: &str,
) -> PyResult<SigningHandle> {
    let signer = pkcs11::Pkcs11Signer::open(module, slot_id, pin, key_label)
        .map_err(PyValueError::new_err)?;
    Ok(SigningHandle {
        signer: Box::new(signer),
    })
}

/// Recompute the engine's §2.4 domain-separated admin-proposal content hash
/// in the authoritative core, so an approving client can verify a proposal's
/// `content_hash` locally instead of trusting a server-supplied value.
/// `action` is the serde map form (`{ "Variant": { snake_case_fields } }`),
/// the same shape [`encode_action`] takes for the governance actions'
/// `action` field.
#[pyfunction]
#[allow(clippy::too_many_arguments)] // mirrors the core hash preimage, field for field
fn admin_proposal_content_hash<'py>(
    py: Python<'py>,
    chain_id: &[u8],
    proposal_id: u64,
    registry_version: u64,
    threshold: u32,
    proposer: &[u8],
    created_height: u64,
    created_ms: u64,
    expiry_ms: u64,
    action: &Bound<'py, PyAny>,
) -> PyResult<Bound<'py, PyBytes>> {
    let chain_id_arr: [u8; 32] = chain_id
        .try_into()
        .map_err(|_| PyValueError::new_err("chain_id must be exactly 32 bytes"))?;
    let proposer_arr: [u8; 20] = proposer
        .try_into()
        .map_err(|_| PyValueError::new_err("proposer must be exactly 20 bytes"))?;
    let action: governance::AdminAction = pythonize::depythonize(action)
        .map_err(|e| PyValueError::new_err(format!("invalid AdminAction: {e}")))?;
    let hash = governance::admin_proposal_content_hash(
        &chain_id_arr,
        governance::ProposalId(proposal_id),
        governance::RegistryVersion(registry_version),
        governance::SignatureThreshold(threshold),
        &governance::SignerAddress(proposer_arr),
        created_height,
        created_ms,
        expiry_ms,
        &action,
    )
    .map_err(map_err)?;
    Ok(PyBytes::new(py, &hash))
}

fn is_unreleased_funded_action(action_type: u8) -> bool {
    use codec::ActionType;

    matches!(
        ActionType::try_from(action_type),
        Ok(ActionType::RequestFundedWithdrawal
            | ActionType::RecordWithdrawalAdmission
            | ActionType::RecordWithdrawalSettlement
            | ActionType::RecordExcludedWithdrawalRefund)
    )
}

fn require_supported_action(action_type: u8) -> PyResult<()> {
    if is_unreleased_funded_action(action_type) {
        return Err(PyValueError::new_err(
            "funded withdrawal action is not supported by this SDK",
        ));
    }
    Ok(())
}

/// Return the SDK's action-type name → code mappings from the Rust core.
/// Generated from the codec so bindings never drift.
#[pyfunction]
fn get_action_types<'py>(py: Python<'py>) -> PyResult<Bound<'py, PyList>> {
    let list = PyList::empty(py);
    for (name, code) in codec::get_action_types() {
        if is_unreleased_funded_action(code) {
            continue;
        }
        let d = PyDict::new(py);
        d.set_item("name", name)?;
        d.set_item("code", code)?;
        list.append(d)?;
    }
    Ok(list)
}

/// Return the error-code manifest — a list of {code, name, meaning} dicts.
/// One entry per ErrorKind variant. Generated from the Rust core so bindings
/// never drift.
#[pyfunction]
fn get_error_code_table<'py>(py: Python<'py>) -> PyResult<Bound<'py, PyList>> {
    let list = PyList::empty(py);
    for kind in core_sdk::error_code_manifest() {
        let d = PyDict::new(py);
        d.set_item("code", kind.code())?;
        d.set_item("name", kind.name())?;
        d.set_item("meaning", kind.meaning())?;
        list.append(d)?;
    }
    Ok(list)
}

/// Classify an engine result using its canonical DeliverTx log. This remains
/// separate from the numeric manifest because legacy engines may emit code 50
/// for open interest while upgraded engines use 50 for slippage and 51 for
/// open interest during a rolling upgrade.
#[pyfunction]
#[pyo3(signature = (code, log=None))]
fn classify_error_name(code: u32, log: Option<&str>) -> Option<&'static str> {
    core_sdk::decode_exec_error_kind(code, log).map(|kind| kind.name())
}

/// Encode the pending-deposits cursor: `signature` (exactly 64 bytes), then
/// `top_index` and `inner_index` as big-endian `u16`, `0xffff` for an absent
/// inner index. Raises `ValueError` for a signature of another length.
#[pyfunction]
fn deposit_cursor_bytes<'py>(
    py: Python<'py>,
    signature: &[u8],
    top_index: u16,
    inner_index: Option<u16>,
) -> PyResult<Bound<'py, PyBytes>> {
    let signature = signature
        .try_into()
        .map_err(|_| PyValueError::new_err("solana_tx_sig must be exactly 64 bytes"))?;
    Ok(PyBytes::new(
        py,
        &core_sdk::reads::deposit_cursor_bytes(
            signature,
            core_sdk::types::DepositLocator {
                top_index,
                inner_index,
            },
        ),
    ))
}

/// Decode a named bridge read into Python values using the shared wire view.
#[pyfunction]
fn decode_bridge_view<'py>(
    py: Python<'py>,
    kind: &str,
    bytes: &[u8],
) -> PyResult<Bound<'py, PyAny>> {
    use core_sdk::bridge_reads::{self, BridgeReadKind};
    let kind = match kind {
        "status" => BridgeReadKind::Status,
        "registry" => BridgeReadKind::Registry,
        "pending-withdrawals" => BridgeReadKind::PendingWithdrawals,
        "pending-deposits" => BridgeReadKind::PendingDeposits,
        "payout-config" => BridgeReadKind::PayoutConfig,
        "agreed-deposits" => BridgeReadKind::AgreedDeposits,
        "parked-deposits" => BridgeReadKind::ParkedDeposits,
        _ => return Err(PyValueError::new_err("unknown bridge view kind")),
    };
    let view = bridge_reads::decode(kind, bytes).map_err(PyValueError::new_err)?;
    pythonize::pythonize(py, &view).map_err(map_pythonize_err)
}

/// Native Python extension module for proof-trading-sdk (internal name: _native).
#[pymodule]
fn _native(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(callback_signer::signing_message, m)?)?;
    m.add_function(wrap_pyfunction!(
        callback_signer::account_ws_auth_message,
        m
    )?)?;
    m.add_function(wrap_pyfunction!(callback_signer::verify_raw_signature, m)?)?;
    m.add_class::<SigningHandle>()?;
    m.add(
        "FinalizedBindingError",
        m.py().get_type::<FinalizedBindingError>(),
    )?;
    m.add(
        "FinalizedLimitError",
        m.py().get_type::<FinalizedLimitError>(),
    )?;
    m.add_function(wrap_pyfunction!(sign_and_encode, m)?)?;
    m.add_function(wrap_pyfunction!(registered_public_key, m)?)?;
    m.add_function(wrap_pyfunction!(registered_address, m)?)?;
    m.add_function(wrap_pyfunction!(sign_and_encode_registered, m)?)?;
    m.add_function(wrap_pyfunction!(sign_registered_account_ws_auth, m)?)?;
    m.add_function(wrap_pyfunction!(sign_account_ws_auth, m)?)?;
    m.add_function(wrap_pyfunction!(encode_signed_tx, m)?)?;
    m.add_function(wrap_pyfunction!(encode_action, m)?)?;
    m.add_function(wrap_pyfunction!(decode_action, m)?)?;
    m.add_function(wrap_pyfunction!(decode_tx, m)?)?;
    m.add_function(wrap_pyfunction!(deposit_cursor_bytes, m)?)?;
    m.add_function(wrap_pyfunction!(decode_bridge_view, m)?)?;
    m.add_function(wrap_pyfunction!(decode_finalized_account, m)?)?;
    m.add_function(wrap_pyfunction!(decode_finalized_agent_authorization, m)?)?;
    m.add_function(wrap_pyfunction!(decode_finalized_recent_nonces, m)?)?;
    m.add_function(wrap_pyfunction!(decode_finalized_open_orders, m)?)?;

    m.add_function(wrap_pyfunction!(decode_finalized_orderbook, m)?)?;
    m.add_function(wrap_pyfunction!(decode_authorities, m)?)?;
    m.add_function(wrap_pyfunction!(decode_liquidation_config, m)?)?;
    m.add(
        "MAX_GOVERNANCE_READ_BYTES",
        core_sdk::governance_reads::MAX_GOVERNANCE_READ_BYTES,
    )?;
    m.add_function(wrap_pyfunction!(decode_markets_snapshot, m)?)?;
    m.add_function(wrap_pyfunction!(decode_account_state, m)?)?;
    m.add_function(wrap_pyfunction!(decode_account_view, m)?)?;
    m.add_function(wrap_pyfunction!(decode_financial_state, m)?)?;
    m.add(
        "MAX_BOOK_BYTES",
        core_sdk::finalized_orderbook::MAX_BOOK_BYTES,
    )?;
    m.add(
        "MAX_ACCOUNT_STATE_BYTES",
        core_sdk::account_state::MAX_ACCOUNT_STATE_BYTES,
    )?;
    m.add(
        "MAX_MARKETS_SNAPSHOT_BYTES",
        market_snapshot::MAX_SNAPSHOT_BYTES,
    )?;
    m.add_function(wrap_pyfunction!(reject_floats, m)?)?;
    m.add_function(wrap_pyfunction!(decode_open_orders, m)?)?;
    m.add(
        "MAX_OPEN_ORDERS_BYTES",
        core_sdk::reads::MAX_OPEN_ORDERS_BYTES,
    )?;
    m.add_function(wrap_pyfunction!(pubkey_to_owner, m)?)?;
    m.add_function(wrap_pyfunction!(verify_signature, m)?)?;
    m.add_function(wrap_pyfunction!(chain_id_from_string, m)?)?;
    m.add_function(wrap_pyfunction!(generate_keypair, m)?)?;
    m.add_function(wrap_pyfunction!(load_key_from_fd, m)?)?;
    #[cfg(feature = "pkcs11")]
    m.add_function(wrap_pyfunction!(load_key_from_pkcs11, m)?)?;
    m.add_function(wrap_pyfunction!(admin_proposal_content_hash, m)?)?;
    m.add_function(wrap_pyfunction!(bridge_message_preimage, m)?)?;
    m.add_function(wrap_pyfunction!(get_action_types, m)?)?;
    m.add_function(wrap_pyfunction!(get_error_code_table, m)?)?;
    m.add_function(wrap_pyfunction!(classify_error_name, m)?)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use core_sdk::{LocalSigner, Signer, SignerError};

    struct WrongKeySigner;

    impl Signer for WrongKeySigner {
        fn public_key(&self) -> [u8; 32] {
            LocalSigner::from_bytes(&[1; 32]).public_key()
        }

        fn try_sign(&self, message: &[u8]) -> Result<[u8; 64], SignerError> {
            LocalSigner::from_bytes(&[2; 32]).try_sign(message)
        }
    }

    #[test]
    fn signing_handle_raises_value_error_for_a_wrong_key_bridge_signature() -> PyResult<()> {
        Python::initialize();
        Python::attach(|py| {
            let handle = Py::new(
                py,
                SigningHandle {
                    signer: Box::new(WrongKeySigner),
                },
            )?;
            let fields = PyDict::new(py);
            fields.set_item("kind", "pause_bridge")?;
            fields.set_item("deployment_id", PyBytes::new(py, &[0xa1; 32]))?;
            fields.set_item("chain_id", PyBytes::new(py, &[0xc7; 32]))?;
            fields.set_item("registry_epoch", 2)?;
            fields.set_item("signed_at_ms", 5)?;

            let Err(err) = handle.call_method1(py, "sign_bridge_message", (fields,)) else {
                panic!("a wrong-key bridge signature must be refused");
            };
            assert!(err.is_instance_of::<PyValueError>(py));
            assert_eq!(
                err.value(py).str()?.to_str()?,
                "signer returned a signature that does not verify against its public key"
            );
            Ok(())
        })
    }
}
