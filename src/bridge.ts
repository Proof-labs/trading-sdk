/**
 * Bridge custody: the messages bridge operators sign, and the canonical
 * payload bytes the engine's withdrawal authorization binds, through the
 * WASM core.
 *
 * Byte layouts are owned by the wire contract (`proof_wire`), the same
 * definitions the engine compiles, so the SDK signs and hashes exactly the
 * bytes the engine checks. The shared vectors in `conformance/` pin them
 * across Rust, TypeScript and Python.
 *
 * A bridge operator's only identity is its registry key. It signs five
 * messages, each submitted on its own; the engine counts the distinct
 * operators whose signature verifies against the named epoch's roster. The
 * signature is the message's authority, not the envelope's, so any envelope
 * signer may submit a signed message.
 */

import type { ExternalSigner } from "./client.js";
import { getWasm } from "./wasm-loader.js";
import type {
  DepositLocator,
  RecordWithdrawalPayout,
  VoteDeposit,
  VotePauseBridge,
  VoteWithdrawalPaid,
  VoteWithdrawalPayoutDead,
} from "./types.js";

/** Signs the bridge preimage with the bridge operator's registry key.
 *  May be asynchronous, for example when a key is held by an HSM, KMS
 *  or remote signer.
 *  With a bare callback, the SDK checks only the signature length. Pass
 *  the full `ExternalSigner` to also verify against its public key. */
export type BridgeMessageSigner = (
  message: Uint8Array,
) => Uint8Array | Promise<Uint8Array>;

/** A bare bridge signing callback or a signer that exposes its public key. */
export type BridgeSigner = BridgeMessageSigner | ExternalSigner;

/** What every bridge-operator message binds, its signed tail: the
 *  deployment and chain it cannot replay across, the registry epoch whose
 *  roster judges it, and the time it is signed at. */
export interface BridgeBinding {
  /** The bridge deployment, as the registry names it (32 bytes). */
  deploymentId: Uint8Array;
  /** The chain id the envelope is signed for (32 bytes). */
  chainId: Uint8Array;
  registryEpoch: bigint;
  /** The Unix time in milliseconds the operator signs at: the latest
   *  committed block's time, not the wall clock, which runs ahead of block
   *  time. The engine refuses a message signed after the executing block, a
   *  vote lifetime (24 hours) or more before it, or at or before the
   *  bridge's last unpause; a vote counts for its lifetime from here. */
  signedAtMs: bigint;
}

/** A binding with its signing time fixed: the one a preimage is built
 *  from. */
export type SignedBridgeBinding = BridgeBinding;

/** The binding, refused when a JavaScript caller leaves out its signing
 *  time: no default exists, since the wall clock runs ahead of block time. */
function signedBinding(binding: BridgeBinding): SignedBridgeBinding {
  const fields = { ...binding };
  if (typeof fields.signedAtMs !== "bigint") {
    throw new TypeError(
      "signedAtMs is required: pass the latest committed block's time",
    );
  }
  fields.deploymentId = snapshotBytes(fields.deploymentId);
  fields.chainId = snapshotBytes(fields.chainId);
  return fields;
}

// Keep the returned fields stable while an asynchronous signer runs. Let
// the preimage encoder reject invalid runtime types rather than coercing them.
function snapshotBytes(bytes: Uint8Array): Uint8Array {
  return bytes instanceof Uint8Array ? new Uint8Array(bytes) : bytes;
}

/** Identity of a legacy direct payout. Do not use it for a hot-vault withdrawal. */
export interface PayoutIdentity {
  withdrawalId: bigint;
  /** The governed Squads vault the payout pays from (32 bytes). */
  vault: Uint8Array;
  /** The Squads vault-transaction index of the payout proposal. */
  squadsTransactionIndex: number;
}

/** One bridge-operator message's signed fields, tagged by `kind`. */
export type BridgeMessageFields =
  | ({ kind: "withdrawalPaid" } & PayoutIdentity & SignedBridgeBinding)
  | ({ kind: "withdrawalPayoutDead" } & PayoutIdentity & SignedBridgeBinding)
  | ({ kind: "payoutRecord" } & PayoutIdentity & SignedBridgeBinding)
  | ({
      kind: "deposit";
      /** The receiving engine account (20 bytes). */
      owner: Uint8Array;
      amountMicroUsdc: bigint;
      /** The observed Solana transfer signature (64 bytes). */
      solanaTxSig: Uint8Array;
      /** Absent is the legacy reading (top-level instruction 0). */
      locator?: DepositLocator | null;
    } & SignedBridgeBinding)
  | ({ kind: "pauseBridge" } & SignedBridgeBinding);

/** The canonical bytes an operator signs for one message: the wire
 *  contract's `vote_message` / `record_message`. Throws naming the field on
 *  a wrong-width input, on a byte field that is not a `Uint8Array`, on a
 *  field the message does not have, and on an inner index of 65535 (the
 *  wire's absent-index sentinel). */
export function bridgeMessagePreimage(fields: BridgeMessageFields): Uint8Array {
  return getWasm().bridge_message_preimage(fields);
}

async function sign(
  signer: BridgeSigner,
  fields: BridgeMessageFields,
): Promise<Uint8Array> {
  const message = bridgeMessagePreimage(fields);
  let publicKey: Uint8Array | undefined;
  let signature: Uint8Array;
  if ("publicKey" in signer && "signRaw" in signer) {
    const key = signer.publicKey;
    if (!(key instanceof Uint8Array) || key.length !== 32) {
      throw new Error("External signer public key must be 32 bytes");
    }
    publicKey = new Uint8Array(key);
    // Give the signer its own buffer so verification uses the original bytes.
    signature = await signer.signRaw(message.slice());
  } else {
    signature = await signer(message);
  }
  if (!(signature instanceof Uint8Array) || signature.length !== 64) {
    throw new Error(
      "bridge message signer must return exactly 64 signature bytes",
    );
  }
  // Copy before verification so the signer cannot later mutate the result.
  const result = new Uint8Array(signature);
  if (
    publicKey &&
    !getWasm().verify_raw_signature(publicKey, result, message)
  ) {
    throw new Error("External signer returned an invalid bridge signature");
  }
  return result;
}

function payoutFields(
  payout: PayoutIdentity,
  binding: BridgeBinding,
): PayoutIdentity & SignedBridgeBinding {
  const fields = { ...payout };
  fields.vault = snapshotBytes(fields.vault);
  return { ...fields, ...signedBinding(binding) };
}

/** Sign a legacy direct-payout `Paid` vote bound to a Squads transaction index.
 *  Do not use this helper for a hot-vault withdrawal. It cannot attest
 *  finalized bridge execution. */
export async function signVoteWithdrawalPaid(
  signer: BridgeSigner,
  payout: PayoutIdentity,
  binding: BridgeBinding,
): Promise<VoteWithdrawalPaid> {
  const fields = payoutFields(payout, binding);
  return {
    ...fields,
    signature: await sign(signer, { ...fields, kind: "withdrawalPaid" }),
  };
}

/** Sign one operator's record of the legacy direct payout it proposed in Squads.
 *  Do not use this helper for a hot-vault withdrawal or its queue admission.
 *  `binding.registryEpoch` is the epoch the proposal was made under. */
export async function signRecordWithdrawalPayout(
  signer: BridgeSigner,
  payout: PayoutIdentity,
  binding: BridgeBinding,
): Promise<RecordWithdrawalPayout> {
  const fields = payoutFields(payout, binding);
  return {
    ...fields,
    signature: await sign(signer, { ...fields, kind: "payoutRecord" }),
  };
}

/** Sign one operator's vote that a recorded legacy direct payout was rejected,
 *  so its slot can be cleared. Do not use this helper for a hot-vault withdrawal.
 *  It cannot attest cancellation or exclusion. */
export async function signVoteWithdrawalPayoutDead(
  signer: BridgeSigner,
  payout: PayoutIdentity,
  binding: BridgeBinding,
): Promise<VoteWithdrawalPayoutDead> {
  const fields = payoutFields(payout, binding);
  return {
    ...fields,
    signature: await sign(signer, { ...fields, kind: "withdrawalPayoutDead" }),
  };
}

/** Sign one operator's vote to credit one observed deposit. */
export async function signVoteDeposit(
  signer: BridgeSigner,
  deposit: Omit<
    VoteDeposit,
    "deploymentId" | "chainId" | "registryEpoch" | "signedAtMs" | "signature"
  >,
  binding: BridgeBinding,
): Promise<VoteDeposit> {
  const observation = { ...deposit };
  observation.owner = snapshotBytes(observation.owner);
  observation.solanaTxSig = snapshotBytes(observation.solanaTxSig);
  const fields = { ...observation, ...signedBinding(binding) };
  if (
    fields.locator &&
    typeof fields.locator === "object" &&
    !Array.isArray(fields.locator)
  ) {
    fields.locator = { ...fields.locator };
  }
  return {
    ...fields,
    signature: await sign(signer, { ...fields, kind: "deposit" }),
  };
}

/** Sign one operator's vote to pause the bridge: the signed tail alone,
 *  its time included. */
export async function signVotePauseBridge(
  signer: BridgeSigner,
  binding: BridgeBinding,
): Promise<VotePauseBridge> {
  const fields = signedBinding(binding);
  return {
    ...fields,
    signature: await sign(signer, { ...fields, kind: "pauseBridge" }),
  };
}

/** Total length of a canonical `WithdrawalAuthorizationV1`. Fixed by construction. */
export const WITHDRAWAL_AUTHORIZATION_LEN = 221;

/**
 * What the withdrawal authorization binds — mirror of
 * `bridge_core::WithdrawalAuthorizationV1` (frozen v1 contract, 221 encoded
 * bytes). `withdrawalAuthorizationDigest` of these fields is the
 * authorization identity the engine binds to a withdrawal's sidecar.
 */
export interface WithdrawalAuthorizationV1 {
  /** 32-byte deployment identity — pins Proof/Solana genesis, program, mint. */
  deploymentId: Uint8Array;
  /** Vault tier wire byte: `1 = Hot`, `2 = Warm`, `3 = Cold`. */
  vaultTier: number;
  /** Engine-assigned withdrawal ID. */
  withdrawalId: bigint;
  /** 20-byte internal account that was debited. */
  proofOwner: Uint8Array;
  /** 32-byte Solana destination wallet. */
  destinationOwner: Uint8Array;
  /** 32-byte Solana destination token account. */
  destinationTokenAcct: Uint8Array;
  /** Destination amount in microUSDC (6 dp). */
  amountMicroUsdc: bigint;
  /** Flat protocol fee in microUSDC (6 dp), retained in the tier vault. */
  feeMicroUsdc: bigint;
  /** Proof block height at which the debit was recorded. */
  engineHeight: bigint;
  /** Signer-registry epoch that authorized the request. */
  signerEpoch: bigint;
  /** Execution may not happen before this Solana slot. */
  notBeforeSlot: bigint;
  /** Execution may not happen after this Solana slot. */
  expiresAtSlot: bigint;
  /** Execution may not happen before this unix second. */
  notBeforeUnixSeconds: bigint;
  /** Execution may not happen after this unix second. */
  expiresAtUnixSeconds: bigint;
}

/**
 * The canonical `WithdrawalAuthorizationV1` bytes — byte-for-byte Rust
 * `encode()`: domain, fields in declaration order, little-endian u64/i64
 * widths, tier as its wire byte. Throws naming the offending field on any
 * wrong-width input (a silently shifted field would corrupt every later one
 * in the fixed layout).
 */
export function encodeWithdrawalAuthorization(
  auth: WithdrawalAuthorizationV1,
): Uint8Array {
  return getWasm().encode_withdrawal_authorization(auth);
}

/**
 * `SHA256(canonical bytes)` — the authorization identity the engine binds
 * (byte-for-byte Rust `digest::<RustCrypto>()`).
 */
export function withdrawalAuthorizationDigest(
  auth: WithdrawalAuthorizationV1,
): Uint8Array {
  return getWasm().withdrawal_authorization_digest(auth);
}

/** u8 wire byte for `VaultTier::Hot`. */
export const VAULT_TIER_HOT = 1;
/** u8 wire byte for `VaultTier::Warm`. */
export const VAULT_TIER_WARM = 2;
/** u8 wire byte for `VaultTier::Cold`. */
export const VAULT_TIER_COLD = 3;
