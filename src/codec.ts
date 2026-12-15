import { Decoder } from "@msgpack/msgpack";
import {
  type Action,
  ActionType,
  type KeyScheme,
  type ActionTypeValue,
  type AdminAction,
  type DecodedAdminAction,
  type DecodedAction,
  type RetiredAdminAction,
} from "./types.js";
import { getWasm } from "./wasm-loader.js";
import {
  adminActionToWasm,
  requireOperatorReceiptSignatureFloor,
  toWasmFields,
  fromWasmFields,
} from "./codec-adapter.js";
import { checkActionType, checkSeq, DOMAIN_PREFIX } from "./crypto.js";

/**
 * The action payload codec and signing now run through the WASM build of the
 * Rust core (`crates/proof-trading-sdk-wasm`), so the bytes are identical to
 * the exchange engine **by construction** — see
 * `docs/adr/0001-wasm-core-vs-parallel-types.md`. The old hand-written
 * positional codec (~770 lines) is gone; this module is a thin, name/enum
 * adapter (`codec-adapter.ts`) plus the outer-envelope framing.
 *
 * **Initialization:** WASM instantiation is asynchronous, so call
 * `await ready()` (re-exported from the SDK entrypoint, or via
 * `ExchangeClient.ready()`) once before any encode/decode/sign call below.
 * After it resolves these functions run synchronously; `getWasm()` throws a
 * clear error if `ready()` has not completed.
 */

/**
 * Envelope version byte — the first element of the wire array
 * `[version, actionType, seq, payload, pubkey, signature]`. The exchange
 * engine accepts only version `2`.
 *
 * Distinct from the signing domain prefix `"ProofExchange-v3"` (see
 * `crypto.ts` and CLAUDE.md "Two distinct version numbers"): the envelope
 * version is `2`, the signing layout is v3.
 */
export const ENVELOPE_VERSION = 2;

/**
 * Envelope version of a transaction signed by a registered key:
 * `[3, actionType, seq, address(20), payload, signature]`. The address's
 * first byte is the key's scheme, which sets the signature length. The key
 * signs `"ProofExchange-v4" || chain_id || 3 || actionType || seq_be ||
 * address || payload`.
 */
export const REGISTERED_ENVELOPE_VERSION = 3;

// Only the OUTER signed-envelope array is still read with @msgpack — that is a
// trivial positional read (version/type/seq/payload-bytes/pubkey/sig), not the
// action codec, so it needs no WASM. `useBigInt64` keeps large seq values exact.
const decoder = new Decoder({ useBigInt64: true });

/**
 * Strict, type-preserving MessagePack preflight for gateway read payloads,
 * backed by the authoritative Rust core (`proof_trading_sdk::msgpack`). It
 * refuses the float families (`0xca`/`0xcb`) — which `@msgpack/msgpack` folds
 * into a plain number, so an integral float passes a `Number.isSafeInteger`
 * check the Python SDK would never accept — along with extensions, non-UTF-8
 * strings, duplicate map keys, over-deep nesting and trailing bytes.
 *
 * Requires `await ready()`, like every codec entry point (see ADR 0001).
 */
export function rejectFloats(bytes: Uint8Array): void {
  try {
    getWasm().reject_floats(bytes);
  } catch (error) {
    throw new Error(
      `strict msgpack preflight: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

/** Decode gateway MessagePack bytes, then run the strict preflight above.
 *
 *  The value decode runs first on purpose: a payload the decoder already
 *  refuses (truncated bytes, an unreadable marker) keeps its own diagnostic,
 *  and the preflight only adds rejections for bytes that decode cleanly — a
 *  float, an extension, a duplicate map key, over-deep nesting or trailing
 *  bytes (see #221). */
export function decodeStrict(bytes: Uint8Array): unknown {
  const value = decoder.decode(bytes);
  rejectFloats(bytes);
  return value;
}

// ---------------------------------------------------------------------------
// Encoding + signing (via WASM)
// ---------------------------------------------------------------------------

// Every retired admin kind must be listed: a `RetiredAdminAction` arm without
// an entry here fails to compile, so the guards below cannot silently let a
// newly retired kind through to `encodeSignedTx`.
const RETIRED_ADMIN_KINDS: Record<RetiredAdminAction["kind"], true> = {
  SetTriggerMarketConfig: true,
};

/** Narrow a decoded admin action (for example `AdminProposalContext.action`)
 * to the current submittable `AdminAction`, excluding retired kinds. It does
 * not validate engine admission or the caller's authority. */
export function isSubmittableAdminAction(
  action: DecodedAdminAction,
): action is AdminAction {
  return !Object.prototype.hasOwnProperty.call(
    RETIRED_ADMIN_KINDS,
    action.kind,
  );
}

/** Narrow a decoded transaction to the current typed submission surface.
 * Excludes retired governance actions; it does not validate engine admission
 * or the caller's authority. Historical decoding and hashing remain available.
 */
export function isSubmittableAction(action: DecodedAction): action is Action {
  return !(
    (action.type === "ProposeAdminAction" ||
      action.type === "ApproveAdminAction") &&
    !isSubmittableAdminAction(action.data.action)
  );
}

// Share the wire encoding between signing and historical canonical-byte checks.
function encodeAnyPayloadBytes(action: DecodedAction): Uint8Array {
  const { actionType, fields } = toWasmFields(action);
  return getWasm().encode_payload(actionType, fields);
}

/**
 * Prepare canonical payload bytes for signing, applying signing-time
 * validation. The bytes match `rmp-serde` — and therefore the engine.
 */
export function encodePayloadBytes(action: Action): Uint8Array {
  requireOperatorReceiptSignatureFloor(action);
  return encodeAnyPayloadBytes(action);
}

/**
 * Encode a signed wire envelope from a pre-computed pubkey + signature.
 * Most callers should use `signAndEncode` instead; this exists for paths that
 * already hold raw signature bytes, including historical transactions.
 */
export function encodeSignedTx(
  action: Action,
  seq: bigint,
  pubkey: Uint8Array,
  signature: Uint8Array,
): Uint8Array {
  const { actionType, fields } = toWasmFields(action);
  const wasm = getWasm();
  const payload = wasm.encode_payload(actionType, fields);
  return wasm.encode_signed_tx(
    actionType,
    payload,
    checkSeq(seq),
    pubkey,
    signature,
  );
}

/**
 * Sign an action and encode it as a V2 wire envelope, binding the signature to
 * `chainId` (audit B4). Production signers must pass
 * `chainIdFromString(cometbftChainId)`; only unit tests should pass
 * `UNBOUND_CHAIN_ID`. `ExchangeClient` resolves and caches this automatically —
 * call this directly only when bypassing the client.
 */
export function signAndEncode(
  chainId: Uint8Array,
  action: Action,
  seq: bigint,
  privateKey: Uint8Array,
): Uint8Array {
  requireOperatorReceiptSignatureFloor(action);
  const { actionType, fields } = toWasmFields(action);
  const wasm = getWasm();
  const payload = wasm.encode_payload(actionType, fields);
  return wasm.sign_and_encode(
    chainId,
    actionType,
    payload,
    checkSeq(seq),
    privateKey,
  );
}

/**
 * Sign and encode a raw pre-encoded payload into a V2 signed envelope. Lower
 * level than `signAndEncode` — callers supply already-encoded payload bytes and
 * the action-type byte directly. Useful for cross-language conformance testing.
 */
export function signEnvelopeFromPayload(
  chainId: Uint8Array,
  actionType: number,
  seq: bigint,
  payloadBytes: Uint8Array,
  privateKey: Uint8Array,
): Uint8Array {
  return getWasm().sign_and_encode(
    chainId,
    checkActionType(actionType),
    payloadBytes,
    checkSeq(seq),
    privateKey,
  );
}

/** A registered key's private half: the 32-byte seed its scheme derives the
 *  key from (the Ed25519 secret key, or the ML-DSA-65 FIPS 204 seed). */
export interface RegisteredKey {
  scheme: KeyScheme;
  seed: Uint8Array;
}

/**
 * Sign an action with a registered key and encode it as a version 3
 * envelope. `RegisterKey` must be signed by the key it registers; any other
 * action signs from the block after the key registered. ML-DSA-65 signs
 * deterministically, so the same inputs give the same bytes.
 */
export function signAndEncodeRegistered(
  chainId: Uint8Array,
  action: Action,
  seq: bigint,
  key: RegisteredKey,
): Uint8Array {
  requireOperatorReceiptSignatureFloor(action);
  const { actionType, fields } = toWasmFields(action);
  const wasm = getWasm();
  const payload = wasm.encode_payload(actionType, fields);
  return wasm.sign_and_encode_registered(
    chainId,
    actionType,
    payload,
    checkSeq(seq),
    key.scheme,
    key.seed,
  );
}

/**
 * The bytes a registered key signs for `action`, for a signer that holds the
 * key outside this process. Pass its signature to `encodeRegisteredTx`.
 */
export function registeredSigningMessage(
  chainId: Uint8Array,
  action: Action,
  seq: bigint,
  address: Uint8Array,
): Uint8Array {
  const { actionType, fields } = toWasmFields(action);
  const wasm = getWasm();
  const payload = wasm.encode_payload(actionType, fields);
  return wasm.registered_signing_message(
    chainId,
    actionType,
    checkSeq(seq),
    address,
    payload,
  );
}

/** Encode a version 3 envelope from a signature by the key registered under
 *  `address`. The signature length must match the address's scheme. */
export function encodeRegisteredTx(
  action: Action,
  seq: bigint,
  address: Uint8Array,
  signature: Uint8Array,
): Uint8Array {
  const { actionType, fields } = toWasmFields(action);
  const wasm = getWasm();
  const payload = wasm.encode_payload(actionType, fields);
  return wasm.encode_registered_tx(
    actionType,
    payload,
    checkSeq(seq),
    address,
    signature,
  );
}

/** Immutable proposal context committed by the §2.4 content hash. Field for
 *  field the hash preimage — see `ApproveAdminAction`, which carries the same
 *  context plus the hash itself. */
export interface AdminProposalContext {
  /** 32-byte chain-id binding (`chainIdFromString(cometbftChainId)`). */
  chainId: Uint8Array;
  proposalId: bigint;
  registryVersion: bigint;
  threshold: number;
  /** Address that created the proposal (20 bytes). */
  proposer: Uint8Array;
  createdHeight: bigint;
  createdMs: bigint;
  expiryMs: bigint;
  action: DecodedAdminAction;
}

/**
 * Recompute the engine's domain-separated admin-proposal content hash
 * (32 bytes) in the authoritative Rust core (§2.4,
 * `PROOF_ADMIN_PROPOSAL_V1` preimage).
 *
 * An approving signer should recompute this from the full proposal context
 * and compare it to the `content_hash` a server hands them — **never sign a
 * hash they did not recompute**. Byte-equality with the engine is pinned by
 * the core's golden-vector test.
 */
export function adminProposalContentHash(
  ctx: AdminProposalContext,
): Uint8Array {
  return getWasm().admin_proposal_content_hash(
    ctx.chainId,
    ctx.proposalId,
    ctx.registryVersion,
    ctx.threshold,
    ctx.proposer,
    ctx.createdHeight,
    ctx.createdMs,
    ctx.expiryMs,
    adminActionToWasm(ctx.action),
  );
}

// ---------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------

/** Every wire action-type byte this SDK build knows — the validation set
 *  behind `peekActionType`'s return type. */
const KNOWN_ACTION_TYPES: ReadonlySet<number> = new Set<number>(
  Object.values(ActionType),
);

/** Peek at the action_type byte without a full decode.
 *
 *  Returns `null` both for structurally unreadable bytes AND for an
 *  action-type slot this SDK build does not know (an unassigned byte, a
 *  newer engine's wire type under an older SDK, or a non-numeric msgpack
 *  value), matching its declared return type — never a raw slot value cast
 *  through unvalidated. Callers that need the raw byte of an unknown envelope
 *  should decode the envelope themselves. */
export function peekActionType(bytes: Uint8Array): ActionTypeValue | null {
  try {
    const envelope = decoder.decode(bytes) as unknown[];
    const raw = envelope[1];
    const value =
      typeof raw === "number"
        ? raw
        : typeof raw === "bigint"
          ? Number(raw)
          : NaN;
    return KNOWN_ACTION_TYPES.has(value) ? (value as ActionTypeValue) : null;
  } catch {
    return null;
  }
}

/**
 * Coerce a decoded msgpack int (returned as `number` for a fixint or `bigint`
 * for a uint64) into a single bigint, so `seq` is one stable type regardless of
 * how the encoder chose to represent it on the wire.
 */
function toBigInt(v: unknown): bigint {
  if (typeof v === "bigint") return v;
  if (typeof v === "number") return BigInt(v);
  throw new Error(`expected number/bigint, got ${typeof v}: ${v}`);
}

/** A decoded wire envelope. Version 2 carries the Ed25519 key that signed
 *  it; version 3 names the address of the registered key that signed it. */
export type DecodedTx = {
  action: DecodedAction;
  seq: bigint;
  signature: Uint8Array;
} & (
  | { version: typeof ENVELOPE_VERSION; pubkey: Uint8Array }
  | { version: typeof REGISTERED_ENVELOPE_VERSION; address: Uint8Array }
);

/** Decode wire bytes into an action + sequence number + auth fields. */
export function decodeTx(bytes: Uint8Array): DecodedTx {
  rejectFloats(bytes);
  const envelope = decoder.decode(bytes) as unknown[];
  const version = envelope[0] as number;
  if (version !== ENVELOPE_VERSION && version !== REGISTERED_ENVELOPE_VERSION) {
    throw new Error(`unsupported version: ${version}`);
  }
  // The core checks a version 3 envelope's address scheme and signature
  // length before any field here is trusted.
  if (version === REGISTERED_ENVELOPE_VERSION) {
    getWasm().check_registered_envelope(bytes);
  }
  const actionType = envelope[1] as ActionTypeValue;
  const seq = toBigInt(envelope[2]);
  const payloadBytes = (
    version === ENVELOPE_VERSION ? envelope[3] : envelope[4]
  ) as Uint8Array;
  // The action payload is decoded by the WASM core (authoritative), then mapped
  // back to the TS `Action` shape by the adapter.
  const action = fromWasmFields(
    actionType,
    getWasm().decode_payload(actionType, payloadBytes),
  );
  const signature = envelope[5] as Uint8Array;
  return version === ENVELOPE_VERSION
    ? { action, seq, version, pubkey: envelope[4] as Uint8Array, signature }
    : { action, seq, version, address: envelope[3] as Uint8Array, signature };
}

// ---------------------------------------------------------------------------
// Signing-preimage decode (signer-side review)
// ---------------------------------------------------------------------------

// The list name wins over its single aliases on the same byte.
const ACTION_TYPE_NAMES: ReadonlyMap<number, string> = new Map(
  Object.entries(ActionType)
    .reverse()
    .map(([name, byte]) => [byte, name]),
);

/**
 * Decoded form of a v3 **signing preimage** — the exact bytes
 * `signingMessage()` produces and an external signer signs. Not to be
 * confused with the wire envelope `decodeTx()` decodes (which additionally
 * carries the pubkey and signature).
 */
export interface DecodedSigningMessage {
  /** The 32-byte chain id the signature will bind to (cross-chain replay guard). */
  chainId: Uint8Array;
  /** Wire action-type byte. */
  actionType: number;
  /** SDK name for `actionType`, or null when this SDK build doesn't know the byte. */
  actionName: string | null;
  /** Per-signer sequence field (u64; big-endian on the wire). */
  seq: bigint;
  /** Raw payload bytes (a MessagePack positional array). */
  payloadBytes: Uint8Array;
  /** The decoded action, or null when the payload could not be decoded. */
  action: DecodedAction | null;
  /** Present exactly when `action` is null — why the payload didn't decode. */
  decodeError: string | null;
}

/**
 * Decode a v3 signing preimage (`DOMAIN_PREFIX(16) || chain_id(32) ||
 * action_type(1) || seq_be(8) || payload`) back into its parts, so a
 * signer-side tool can show a human WHAT they are about to sign on a trust
 * base independent of whoever built the bytes — the external-signer
 * counterpart of `decodeTx()`.
 *
 * Throws when the input is structurally not a Proof v3 signing preimage
 * (too short, or wrong domain prefix) — a signer tool should treat that as
 * "refuse loudly", not display garbage. An unknown action-type byte or an
 * undecodable payload is NOT structural: the envelope fields still parse
 * and are returned, with `action: null` and `decodeError` explaining why —
 * newer wire actions than this SDK build must degrade to "cannot decode,
 * here are the raw bytes", never to a false structural rejection.
 *
 * The payload is decoded — and re-encoded for the canonical-form check —
 * through the WASM core. This checks canonical encoding, including for
 * historical payloads that the current SDK would refuse to sign.
 */
export function decodeSigningMessage(msg: Uint8Array): DecodedSigningMessage {
  const headerLen = DOMAIN_PREFIX.length + 32 + 1 + 8;
  if (msg.length < headerLen) {
    throw new Error(
      `not a Proof v3 signing message: ${msg.length} bytes is shorter than ` +
        `the ${headerLen}-byte fixed header`,
    );
  }
  for (let i = 0; i < DOMAIN_PREFIX.length; i++) {
    if (msg[i] !== DOMAIN_PREFIX[i]) {
      throw new Error(
        'not a Proof v3 signing message: missing the "ProofExchange-v3" ' +
          "domain prefix",
      );
    }
  }

  let offset = DOMAIN_PREFIX.length;
  const chainId = msg.slice(offset, offset + 32);
  offset += 32;
  const actionType = msg[offset++];
  const seq = new DataView(msg.buffer, msg.byteOffset + offset, 8).getBigUint64(
    0,
    false, // big-endian, mirroring signingMessage()
  );
  offset += 8;
  const payloadBytes = msg.slice(offset);

  let actionName = ACTION_TYPE_NAMES.get(actionType) ?? null;
  let action: DecodedAction | null = null;
  let decodeError: string | null = null;
  if (actionName === null) {
    decodeError = `unknown action type 0x${actionType.toString(16).padStart(2, "0")} — not in this SDK build`;
  } else {
    try {
      // Decode via the WASM core (authoritative), then confirm the bytes are
      // the canonical representation by re-encoding through the same core and
      // comparing — a non-canonical payload is not something we can safely
      // display, so it degrades to `decodeError`.
      const decodedAction = fromWasmFields(
        actionType as ActionTypeValue,
        getWasm().decode_payload(actionType, payloadBytes),
      );
      // Re-encoding also applies the adapter's structural validation.
      // Historical actions must still round-trip even when they cannot be
      // narrowed to the current typed submission surface.
      const canonicalPayloadBytes = encodeAnyPayloadBytes(decodedAction);
      const isCanonical =
        canonicalPayloadBytes.length === payloadBytes.length &&
        canonicalPayloadBytes.every((byte, i) => byte === payloadBytes[i]);
      if (!isCanonical) {
        throw new Error(
          "payload is not the canonical representation this SDK can safely display",
        );
      }
      action = decodedAction;
      // A list byte names its single or list form by entry count.
      actionName = decodedAction.type;
    } catch (e) {
      decodeError = e instanceof Error ? e.message : String(e);
    }
  }

  return {
    chainId,
    actionType,
    actionName,
    seq,
    payloadBytes,
    action,
    decodeError,
  };
}
