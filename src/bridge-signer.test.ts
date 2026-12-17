import { describe, expect, it, vi } from "vitest";
import {
  getPublicKey,
  sign,
  signRecordWithdrawalPayout,
  signVoteDeposit,
  signVotePauseBridge,
  signVoteWithdrawalPaid,
  signVoteWithdrawalPayoutDead,
  type BridgeMessageSigner,
  type BridgeSigner,
  type ExternalSigner,
} from "./index.js";

const binding = {
  deploymentId: new Uint8Array(32).fill(0xa1),
  chainId: new Uint8Array(32).fill(0xc7),
  registryEpoch: 2n,
  signedAtMs: 1_700_000_000_123n,
};
const payout = {
  withdrawalId: 7n,
  vault: new Uint8Array(32).fill(0xb2),
  squadsTransactionIndex: 3,
};
const deposit = {
  owner: new Uint8Array(20).fill(0xc3),
  amountMicroUsdc: 50_000_000n,
  solanaTxSig: new Uint8Array(64).fill(0xd4),
};

const seed = new Uint8Array(32).fill(1);
const operatorSigner = {
  publicKey: getPublicKey(seed),
  async signRaw(message: Uint8Array) {
    return sign(seed, message);
  },
} satisfies ExternalSigner;
const signWithCallback: BridgeMessageSigner = (message) => sign(seed, message);

const helpers = {
  signVoteWithdrawalPaid: (signer: BridgeSigner) =>
    signVoteWithdrawalPaid(signer, payout, binding),
  signRecordWithdrawalPayout: (signer: BridgeSigner) =>
    signRecordWithdrawalPayout(signer, payout, binding),
  signVoteWithdrawalPayoutDead: (signer: BridgeSigner) =>
    signVoteWithdrawalPayoutDead(signer, payout, binding),
  signVoteDeposit: (signer: BridgeSigner) =>
    signVoteDeposit(signer, deposit, binding),
  signVotePauseBridge: (signer: BridgeSigner) =>
    signVotePauseBridge(signer, binding),
};

describe.each(Object.entries(helpers))("%s", (_name, signMessage) => {
  it("accepts the matching external signer and preserves callback output", async () => {
    const expected = await signMessage(signWithCallback);
    await expect(signMessage(operatorSigner)).resolves.toEqual(expected);
  });

  it("rejects a signature produced by a different key", async () => {
    const otherSeed = new Uint8Array(32).fill(2);
    const wrongSigner = {
      ...operatorSigner,
      async signRaw(message: Uint8Array) {
        return sign(otherSeed, message);
      },
    };
    await expect(signMessage(wrongSigner)).rejects.toThrow(
      "External signer returned an invalid bridge signature",
    );
  });
});

it("rejects an external signer that signs a changed preimage", async () => {
  await expect(
    signVotePauseBridge(
      {
        publicKey: operatorSigner.publicKey,
        async signRaw(message) {
          message[0] ^= 1;
          return sign(seed, message);
        },
      },
      binding,
    ),
  ).rejects.toThrow("External signer returned an invalid bridge signature");
});

it("uses signRaw and verifies the key even when the external signer is callable", async () => {
  const otherSeed = new Uint8Array(32).fill(2);
  const callback = vi.fn(signWithCallback);
  const callableSigner = Object.assign(callback, {
    publicKey: operatorSigner.publicKey,
    signRaw: vi.fn(async (message: Uint8Array) => sign(otherSeed, message)),
  });
  await expect(
    signVotePauseBridge(callableSigner, binding).then(() => undefined),
  ).rejects.toThrow("External signer returned an invalid bridge signature");
  expect(callableSigner.signRaw).toHaveBeenCalledOnce();
  expect(callback).not.toHaveBeenCalled();
});

it("rejects small-order points from a keyed signer, but accepts a bare callback", async () => {
  // The encoded Edwards identity is a small-order point.
  const publicKey = new Uint8Array(32);
  publicKey[0] = 1;
  const signature = new Uint8Array(64);
  signature[0] = 1;
  await expect(
    signVotePauseBridge(
      {
        publicKey,
        async signRaw() {
          return signature;
        },
      },
      binding,
    ),
  ).rejects.toThrow("External signer returned an invalid bridge signature");
  await expect(
    signVotePauseBridge(() => signature, binding),
  ).resolves.toMatchObject({ signature });
});

it("rejects a malformed external signer key before signing", async () => {
  await expect(
    signVotePauseBridge(
      {
        publicKey: new Uint8Array(31),
        async signRaw() {
          throw new Error("signRaw must not be called");
        },
      },
      binding,
    ),
  ).rejects.toThrow("External signer public key must be 32 bytes");
});

it("rejects a short external signer signature", async () => {
  await expect(
    signVotePauseBridge(
      { ...operatorSigner, signRaw: async () => new Uint8Array(63) },
      binding,
    ),
  ).rejects.toThrow("exactly 64 signature bytes");
});

it("rejects a signature with a non-canonical scalar", async () => {
  await expect(
    signVotePauseBridge(
      {
        ...operatorSigner,
        async signRaw(message) {
          const signature = sign(seed, message);
          signature.fill(0xff, 32);
          return signature;
        },
      },
      binding,
    ),
  ).rejects.toThrow("External signer returned an invalid bridge signature");
});

it("verifies against the key supplied before signing", async () => {
  const publicKey = operatorSigner.publicKey.slice();
  const otherSeed = new Uint8Array(32).fill(2);
  await expect(
    signVotePauseBridge(
      {
        publicKey,
        async signRaw(message) {
          publicKey.set(getPublicKey(otherSeed));
          return sign(otherSeed, message);
        },
      },
      binding,
    ),
  ).rejects.toThrow("External signer returned an invalid bridge signature");
});

it("returns a copy of the callback's signature", async () => {
  const signature = new Uint8Array(64).fill(1);
  const result = await signVotePauseBridge(() => signature, binding);
  signature.fill(0);
  expect(result.signature.every((byte) => byte === 1)).toBe(true);
});

it("returns the signed fields even if their source changes during signing", async () => {
  const deploymentId = binding.deploymentId.slice();
  const vault = payout.vault.slice();
  const expected = await signVoteWithdrawalPaid(
    operatorSigner,
    payout,
    binding,
  );
  const result = await signVoteWithdrawalPaid(
    {
      ...operatorSigner,
      async signRaw(message) {
        deploymentId.fill(0);
        vault.fill(0);
        return sign(seed, message);
      },
    },
    { ...payout, vault },
    { ...binding, deploymentId },
  );
  expect(result).toEqual(expected);
});

it("names a byte field that an untyped caller leaves out", async () => {
  const { vault: _vault, ...withoutVault } = payout;
  await expect(
    signVoteWithdrawalPaid(
      operatorSigner,
      withoutVault as typeof payout,
      binding,
    ),
  ).rejects.toThrow("missing field `vault`");
  const { chainId: _chainId, ...withoutChain } = binding;
  await expect(
    signVotePauseBridge(operatorSigner, withoutChain as typeof binding),
  ).rejects.toThrow("missing field `chainId`");
});

function readOnce<T>(value: T) {
  return vi
    .fn<() => T>(() => {
      throw new Error("field read twice");
    })
    .mockReturnValueOnce(value);
}

it("captures the payout vault and binding getters once before signing", async () => {
  const vault = readOnce(payout.vault);
  const deploymentId = readOnce(binding.deploymentId);
  const chainId = readOnce(binding.chainId);
  const signedAtMs = readOnce(binding.signedAtMs);
  const expected = await signVoteWithdrawalPaid(
    operatorSigner,
    payout,
    binding,
  );
  const result = await signVoteWithdrawalPaid(
    operatorSigner,
    {
      ...payout,
      get vault() {
        return vault();
      },
    },
    {
      ...binding,
      get deploymentId() {
        return deploymentId();
      },
      get chainId() {
        return chainId();
      },
      get signedAtMs() {
        return signedAtMs();
      },
    },
  );
  expect(result).toEqual(expected);
});

it("captures the deposit owner and transfer signature getters once", async () => {
  const owner = readOnce(deposit.owner);
  const solanaTxSig = readOnce(deposit.solanaTxSig);
  const expected = await signVoteDeposit(operatorSigner, deposit, binding);
  const result = await signVoteDeposit(
    operatorSigner,
    {
      ...deposit,
      get owner() {
        return owner();
      },
      get solanaTxSig() {
        return solanaTxSig();
      },
    },
    binding,
  );
  expect(result).toEqual(expected);
});
