import * as ed25519 from "@noble/ed25519";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { sha512 } from "@noble/hashes/sha2.js";

// noble/ed25519 v3 requires injecting sha512 for synchronous sign/verify
// (v2 used `etc.sha512Sync`; v3 moved the hook to `hashes.sha512`).
//
// Use namespace reflection rather than a named `hashes` import. Some browser
// bundlers coalesce another dependency's noble v2 copy while traversing a
// packaged SDK, and v2 does not export `hashes`; a named import then fails the
// production build before pnpm's issuer-scoped v3 resolution can run. Both
// supported APIs are wired explicitly and fail closed if neither is present.
type Sha512Hook = (message: Uint8Array) => Uint8Array;
type NobleHashes = { sha512?: Sha512Hook };
type NobleEtcV2 = typeof ed25519.etc & {
  sha512Sync?: (...messages: Uint8Array[]) => Uint8Array;
};
type NobleUtilsCompat = typeof ed25519.utils & {
  randomPrivateKey?: () => Uint8Array;
};

const nobleHashes = Reflect.get(ed25519, "hashes") as NobleHashes | undefined;
if (nobleHashes) {
  nobleHashes.sha512 = sha512;
} else {
  const nobleEtc = ed25519.etc as NobleEtcV2;
  if (!("sha512Sync" in nobleEtc)) {
    throw new Error("unsupported @noble/ed25519 hash API");
  }
  nobleEtc.sha512Sync = (...messages) =>
    sha512(nobleEtc.concatBytes(...messages));
}

/**
 * Domain separator matching Rust: `b"ProofExchange-v3"` (16 bytes).
 * Bumped from v2 on 2026-04-23 (audit finding B4) when the envelope
 * gained a 32-byte `chain_id` binding. A v2-signed tx submitted to a
 * v3 engine verifies against different message bytes and fails —
 * protects against cross-chain and post-wipe replay.
 */
/**
 * The 16-byte signing domain prefix every v3 signing message starts with.
 * Exported so signer-side tools can recognize (and decode) a Proof signing
 * preimage before putting it in front of a human — see
 * `decodeSigningMessage()` in codec.ts. Changing this value is a MAJOR wire
 * break (see CLAUDE.md "Versioning"); it is distinct from the envelope
 * version byte (`ENVELOPE_VERSION` = 2).
 */
export const DOMAIN_PREFIX = new TextEncoder().encode("ProofExchange-v3");

/**
 * 32-byte zero chain_id — unbound chain. Production signers MUST
 * use a real chain_id (typically `keccak256(cometbft_chain_id_string)`)
 * or their signatures are trivially replayable on any other
 * zero-chain_id deployment.
 *
 * NOTE: Treat this as read-only. It is a single shared instance and
 * cannot be truly frozen — `Object.freeze` throws on a non-empty typed
 * array, and freezing the backing `ArrayBuffer` does not stop element
 * writes through the view. Do NOT mutate it; copy it (`.slice()`) first
 * if you need a writable 32-byte buffer. `ExchangeClient` defensively
 * copies before caching so an external mutation cannot corrupt its
 * signing chain_id.
 */
export const UNBOUND_CHAIN_ID = new Uint8Array(32);

/**
 * Hash a CometBFT chain_id string into the 32-byte binding used by
 * the v3 signing envelope. Matches `chain_id_from_string` in Rust
 * `crypto.rs` byte-for-byte.
 */
export function chainIdFromString(chainId: string): Uint8Array {
  return keccak_256(new TextEncoder().encode(chainId));
}

/** Generate a new Ed25519 keypair. */
export function generateKeypair(): {
  privateKey: Uint8Array;
  publicKey: Uint8Array;
} {
  const nobleUtils = ed25519.utils as NobleUtilsCompat;
  const randomSecretKey =
    Reflect.get(nobleUtils, "randomSecretKey") ?? nobleUtils.randomPrivateKey;
  if (typeof randomSecretKey !== "function") {
    throw new Error("unsupported @noble/ed25519 random-key API");
  }
  const privateKey = randomSecretKey.call(nobleUtils) as Uint8Array;
  const publicKey = ed25519.getPublicKey(privateKey);
  return { privateKey, publicKey };
}

/** Get public key from private key. */
export function getPublicKey(privateKey: Uint8Array): Uint8Array {
  return ed25519.getPublicKey(privateKey);
}

/**
 * Derive 20-byte owner address from 32-byte Ed25519 public key.
 * keccak256(pubkey)[12..32] — matches Rust `pubkey_to_owner`.
 */
export function pubkeyToOwner(pubkey: Uint8Array): Uint8Array {
  if (pubkey.length !== 32)
    throw new Error(
      `Ed25519 public key must be 32 bytes, got ${pubkey.length}`,
    );
  const hash = keccak_256(pubkey);
  return hash.slice(12, 32);
}

/**
 * The account an `agentPubkey` names: the owner an Ed25519 key derives, or a
 * registered key's address, which is given as is.
 */
export function agentAddress(agentPubkey: Uint8Array): Uint8Array {
  return agentPubkey.length === 20
    ? agentPubkey.slice()
    : pubkeyToOwner(agentPubkey);
}

/**
 * Domain separator for derived sub-account addresses. Matches Rust
 * `SUB_ACCOUNT_DERIVATION_DOMAIN` byte-for-byte; the instantiation is frozen
 * (wire#21 golden vectors) — changing it changes every derived address and
 * requires a new domain string.
 */
export const SUB_ACCOUNT_DERIVATION_DOMAIN = new TextEncoder().encode(
  "ProofExchange-sub-account-v1",
);

/**
 * Derive a sub-account address from its master and client-chosen id:
 * `keccak256(SUB_ACCOUNT_DERIVATION_DOMAIN || master(20) || sub_account_id(4,
 * big-endian))[0..20]` — matches Rust `derive_sub_account` byte-for-byte.
 *
 * Pure: the master can always derive and sign for any id, even one the
 * engine has not registered yet (registration is a separate, gated action).
 * Derived addresses are not keypair addresses — no private key exists for
 * them; the address space is disjoint from `pubkeyToOwner` by the domain
 * prefix. The id must be an integer in `1..=0xFFFFFFFF`; 0 is not a valid
 * sub-account id and the engine rejects it at `CreateSubAccount`.
 */
export function deriveSubAccount(
  master: Uint8Array,
  subAccountId: number,
): Uint8Array {
  if (master.length !== 20) {
    throw new Error(`master must be 20 bytes, got ${master.length}`);
  }
  if (
    !Number.isInteger(subAccountId) ||
    subAccountId < 1 ||
    subAccountId > 0xffffffff
  ) {
    throw new Error(
      `subAccountId must be an integer in 1..=4294967295, got ${subAccountId}`,
    );
  }
  const preimage = new Uint8Array(
    SUB_ACCOUNT_DERIVATION_DOMAIN.length + 20 + 4,
  );
  preimage.set(SUB_ACCOUNT_DERIVATION_DOMAIN, 0);
  preimage.set(master, SUB_ACCOUNT_DERIVATION_DOMAIN.length);
  preimage.set(
    new Uint8Array([
      (subAccountId >>> 24) & 0xff,
      (subAccountId >>> 16) & 0xff,
      (subAccountId >>> 8) & 0xff,
      subAccountId & 0xff,
    ]),
    SUB_ACCOUNT_DERIVATION_DOMAIN.length + 20,
  );
  return keccak_256(preimage).slice(0, 20);
}

/** Convert a 20-byte address to hex string. */
export function ownerToHex(owner: Uint8Array): string {
  return bytesToHex(owner);
}

/**
 * Parse a hex string (with or without a `0x` prefix) into bytes.
 *
 * Throws on malformed input — an odd number of digits or any
 * non-hexadecimal character — rather than silently substituting zero
 * bytes (`parseInt` on bad input yields `NaN`, which coerces to `0` in a
 * `Uint8Array`). Silent corruption on a key/address/signature field is a
 * security hazard, so validate up front.
 */
export function hexToBytes(hex: string): Uint8Array {
  const h = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (h.length % 2 !== 0) {
    throw new Error(`invalid hex: odd number of digits (${h.length})`);
  }
  if (h.length > 0 && !/^[0-9a-fA-F]+$/.test(h)) {
    throw new Error("invalid hex: non-hexadecimal characters");
  }
  const bytes = new Uint8Array(h.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/** Convert bytes to hex string. */
export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// Check before writing to a byte array, DataView, or a wasm-bindgen integer.
export function checkSeq(seq: bigint): bigint {
  if (typeof seq !== "bigint" || seq < 0n || seq > 0xffff_ffff_ffff_ffffn) {
    throw new RangeError(`seq must be a u64 bigint, got ${String(seq)}`);
  }
  return seq;
}

export function checkActionType(actionType: number): number {
  if (!Number.isInteger(actionType) || actionType < 0 || actionType > 0xff) {
    throw new RangeError(`actionType must be a byte, got ${actionType}`);
  }
  return actionType;
}

/**
 * Construct the deterministic signing message for a transaction.
 *
 * V3 layout: `DOMAIN_PREFIX(16) || chain_id(32) || action_type(1) || seq_be(8) || payload`
 *
 * Matches Rust `signing_message()` in `crypto.rs`. The `chainId`
 * argument must be 32 bytes — usually `chainIdFromString(cometbft_chain_id)`
 * or `UNBOUND_CHAIN_ID` for unit-test-only use.
 * Throws `RangeError` if `actionType` is not a byte or `seq` is not a u64 bigint.
 */
export function signingMessage(
  chainId: Uint8Array,
  actionType: number,
  seq: bigint,
  payload: Uint8Array,
): Uint8Array {
  if (chainId.length !== 32) {
    throw new Error(`chain_id must be 32 bytes, got ${chainId.length}`);
  }
  checkActionType(actionType);
  checkSeq(seq);
  const msg = new Uint8Array(
    DOMAIN_PREFIX.length + 32 + 1 + 8 + payload.length,
  );
  let offset = 0;
  msg.set(DOMAIN_PREFIX, offset);
  offset += DOMAIN_PREFIX.length;
  msg.set(chainId, offset);
  offset += 32;
  msg[offset++] = actionType;
  // seq as big-endian u64
  const view = new DataView(msg.buffer, msg.byteOffset + offset, 8);
  view.setBigUint64(0, seq, false); // false = big-endian
  offset += 8;
  msg.set(payload, offset);
  return msg;
}

/** Sign a message with Ed25519. Returns 64-byte signature. */
export function sign(privateKey: Uint8Array, message: Uint8Array): Uint8Array {
  return ed25519.sign(message, privateKey);
}

/** Verify an Ed25519 signature. */
export function verify(
  publicKey: Uint8Array,
  signature: Uint8Array,
  message: Uint8Array,
): boolean {
  return ed25519.verify(signature, message, publicKey);
}
