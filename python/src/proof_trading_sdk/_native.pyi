from typing import Any, Literal, Optional, overload

class SigningHandle:
    """Opaque signing key. Exposes the public key, derived owner, and a
    sign-and-encode operation — but never the secret bytes. Returned by
    :func:`load_key_from_fd`; the key lives in Rust memory (zeroized on drop)
    or, for HSM-backed signers, on the device."""

    @property
    def public_key(self) -> bytes: ...
    @property
    def owner(self) -> bytes: ...
    def sign_account_ws_auth(self, chain_id: bytes, timestamp_ms: int, after_id: int = 0) -> bytes:
        """Sign owner-bound account-stream auth with a JSON-safe cursor."""
        ...
    def sign_and_encode(
        self,
        chain_id: bytes,
        action_type: int,
        action_payload: bytes,
        seq: int,
    ) -> bytes: ...
    def sign_bridge_message(self, fields: dict[str, Any]) -> bytes:
        """Sign one bridge-operator message, built and length-checked in Rust
        from ``fields`` (tagged by ``kind``). Never signs arbitrary bytes."""
        ...
    def __repr__(self) -> str: ...

def generate_keypair(seed: Optional[bytes] = None) -> dict[str, bytes]:
    ...

def load_key_from_fd(fd: int) -> SigningHandle:
    """Read a 32-byte key from ``fd``. The fd stays open; the caller closes it."""
    ...

def load_key_from_pkcs11(
    module: str,
    slot_id: int,
    pin: str,
    key_label: str,
) -> SigningHandle:
    """Bind to an Ed25519 key resident in a PKCS#11 token (HSM).

    Signing happens on the device; the private key never enters this process.
    References an existing key by ``key_label`` (no import/generation). ``pin``
    is used only to log in and is not retained. ``module`` is the path to the
    vendor PKCS#11 ``.so``. Requires the native ``pkcs11`` feature (default-on).
    """
    ...

def pubkey_to_owner(pubkey: bytes) -> bytes:
    ...

def sign_and_encode(
    chain_id: bytes,
    action_type: int,
    action_payload: bytes,
    seq: int,
    secret_key: bytes,
) -> bytes:
    ...

def registered_public_key(scheme: int, seed: bytes) -> bytes:
    """The public key a 32-byte registered-key seed derives under ``scheme``
    (0x01 Ed25519, 0x02 ML-DSA-65, 0x03 FN-DSA-512)."""
    ...

def registered_address(scheme: int, public_key: bytes) -> bytes:
    """The 20-byte address a registered ``public_key`` signs for:
    ``scheme || keccak256(scheme || key)[..19]``. Every later action of the
    key names this address."""
    ...

def sign_registered_account_ws_auth(
    chain_id: bytes, timestamp_ms: int, scheme: int, seed: bytes, after_id: int = 0
) -> bytes:
    """Sign the account-stream challenge for a registered key's own account."""


def sign_and_encode_registered(
    chain_id: bytes,
    action_type: int,
    action_payload: bytes,
    seq: int,
    scheme: int,
    seed: bytes,
) -> bytes:
    """Sign with a registered key and encode the version 3 envelope
    ``[3, action_type, seq, address, payload, signature]``."""
    ...

def sign_account_ws_auth(
    chain_id: bytes, timestamp_ms: int, secret_key: bytes, after_id: int = 0,
) -> bytes:
    """Sign owner-bound account-stream auth with a JSON-safe cursor."""
    ...

def encode_signed_tx(
    action_type: int,
    action_payload: bytes,
    seq: int,
    pubkey: bytes,
    signature: bytes,
) -> bytes:
    ...

def signing_message(chain_id: bytes, action_type: int, seq: int, payload: bytes) -> bytes:
    """Canonical transaction message, owned by the shared Rust core."""
    ...

def account_ws_auth_message(
    chain_id: bytes, public_key: bytes, timestamp_ms: int, after_id: int = 0,
) -> bytes:
    """Owner-bound account-stream authentication message."""
    ...

def verify_raw_signature(public_key: bytes, signature: bytes, message: bytes) -> bool:
    """Strict Ed25519 verification for callback results."""
    ...

def encode_action(action_type: int, fields: dict[str, object]) -> bytes:
    ...

def decode_action(action_type: int, payload: bytes) -> dict[str, object]:
    ...

def decode_tx(tx_bytes: bytes) -> dict[str, object]:
    """Envelope fields: version 2 carries ``pubkey``, version 3 the
    ``address`` of the registered key that signed it."""
    ...

MAX_MARKETS_SNAPSHOT_BYTES: int
"""Largest complete ``GET /v1/markets-snapshot`` body the decoder accepts."""

MAX_OPEN_ORDERS_BYTES: int

def decode_open_orders(bytes: bytes, owner: bytes) -> list[dict[str, object]]:
    """Decode canonical resting orders; raises ValueError on malformed or foreign rows."""
    ...

def decode_markets_snapshot(body: bytes, chain_id: bytes) -> dict[str, object]:
    """Decode a complete ``GET /v1/markets-snapshot`` response body bound to
    ``chain_id``. Raises ``ValueError`` on any fault; nothing partial is
    returned."""
    ...

def verify_signature(
    chain_id: bytes,
    pubkey: bytes,
    signature: bytes,
    action_type: int,
    seq: int,
    payload: bytes,
) -> bool:
    ...

def chain_id_from_string(chain_id: str) -> bytes:
    ...

def bridge_message_preimage(fields: dict[str, Any]) -> bytes:
    """The canonical bytes a bridge operator signs for one message, tagged by
    ``kind``: ``withdrawal_paid``, ``withdrawal_payout_dead``,
    ``payout_record``, ``deposit`` or ``pause_bridge``."""
    ...

def deposit_cursor_bytes(
    signature: bytes, top_index: int, inner_index: int | None
) -> bytes:
    """Encode the transfer identity for the pending-deposits cursor."""
    ...

@overload
def decode_bridge_view(kind: Literal["status"], bytes: bytes) -> str:
    """Decode the bridge status. Raises ``ValueError`` for malformed input."""
    ...
@overload
def decode_bridge_view(
    kind: Literal["registry", "pending-withdrawals", "pending-deposits",
                  "agreed-deposits", "parked-deposits"],
    bytes: bytes,
) -> dict[str, Any]: ...
@overload
def decode_bridge_view(
    kind: Literal["payout-config"], bytes: bytes
) -> dict[str, Any] | None: ...
@overload
def decode_bridge_view(kind: str, bytes: bytes) -> str | dict[str, Any] | None:
    """Decode a bridge view. Raises ``ValueError`` for malformed input or an unknown kind."""
    ...

def admin_proposal_content_hash(
    chain_id: bytes,
    proposal_id: int,
    registry_version: int,
    threshold: int,
    proposer: bytes,
    created_height: int,
    created_ms: int,
    expiry_ms: int,
    action: dict[str, object] | str,
) -> bytes:
    """Recompute the engine's §2.4 domain-separated admin-proposal content
    hash in the authoritative Rust core, so an approving client can verify a
    server-supplied ``content_hash`` locally. ``action`` is the serde map form
    (``{"Variant": {snake_case_fields}}``), as used by :func:`encode_action`
    for the governance actions' ``action`` field — except for a fieldless UNIT
    variant, which serde represents as the bare variant-name string (e.g.
    ``"UnpauseBridge"``). A fieldless STRUCT variant (``Variant {}``) is NOT
    one of those and keeps the ``{"Variant": {}}`` map form."""
    ...

def get_action_types() -> list[dict[str, object]]:
    ...

def get_error_code_table() -> list[dict[str, object]]:
    ...

MAX_BOOK_BYTES: int
MAX_ACCOUNT_STATE_BYTES: int

def decode_account_view(bytes: bytes) -> dict: ...

def decode_financial_state(bytes: bytes) -> dict:
    """Version 2 financial read; ``fee_override_seq`` is left out when the node predates it."""
    ...

def decode_account_state(bytes: bytes, owner: bytes) -> dict:
    """Canonical raw account state with owner binding and strict record widths."""
    ...
class FinalizedBindingError(ValueError): ...
class FinalizedLimitError(ValueError): ...

def decode_finalized_account(bytes: bytes, owner: bytes) -> dict: ...
def decode_finalized_agent_authorization(bytes: bytes) -> bool: ...
def decode_finalized_recent_nonces(bytes: bytes) -> list[int]: ...
def decode_finalized_open_orders(bytes: bytes, owner: bytes, limit: int) -> list[dict]: ...

def decode_finalized_orderbook(bytes: bytes, depth: int) -> dict:
    ...

MAX_GOVERNANCE_READ_BYTES: int

def decode_authorities(bytes: bytes) -> dict:
    ...

def decode_liquidation_config(bytes: bytes) -> tuple:
    ...

def reject_floats(bytes: bytes) -> None:
    """Raise ValueError unless ``bytes`` is one MessagePack value with no float,
    extension, non-UTF-8 string, duplicate map key, over-deep nesting or
    trailing bytes."""
    ...

def classify_error_name(code: int, log: Optional[str] = None) -> Optional[str]:
    """The engine error name for ``code``, reading ``log`` where the code alone
    is ambiguous; ``None`` for a code this build does not know."""
    ...
