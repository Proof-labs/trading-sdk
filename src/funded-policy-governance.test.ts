import { Decoder, Encoder } from "@msgpack/msgpack";
import { expect, it } from "vitest";
import {
  ActionType,
  adminProposalContentHash,
  chainIdFromString,
  decodeSigningMessage,
  decodeTx,
  encodePayloadBytes,
  getPublicKey,
  pubkeyToOwner,
  signAndEncode,
  signingMessage,
  type AdminAction,
  type GovernanceAction,
} from "./index.js";
import { decodeProposalPage } from "./governance-query.js";

const run = (start: number) =>
  Uint8Array.from({ length: 32 }, (_, i) => start + i);
const policy = {
  kind: "SetFundedWithdrawalPolicy",
  value: {
    deployment: run(0x10),
    registryEpoch: 7n,
    program: run(0x30),
    proofGenesis: run(0x50),
    solanaGenesis: run(0x70),
    bridgeMinimum: 1_000_000n,
    withdrawal: {
      feeMicroUsdc: 2_000_000n,
      minWithdrawalMicroUsdc: 3_000_000n,
    },
    maxAgeSeconds: 60n,
    maxFutureSkewSeconds: 5n,
    admissionBudgetSeconds: 900n,
  },
} satisfies AdminAction;

// proof-wire v18.1.0 vectors/set_funded_withdrawal_policy.hex
const canonicalPolicy = Uint8Array.from(
  Buffer.from(
    "81b953657446756e6465645769746864726177616c506f6c6963799adc0020101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f07dc0020303132333435363738393a3b3c3d3e3f404142434445464748494a4b4c4d4e4fc420505152535455565758595a5b5c5d5e5f606162636465666768696a6b6c6d6e6fdc0020707172737475767778797a7b7c7d7e7fcc80cc81cc82cc83cc84cc85cc86cc87cc88cc89cc8acc8bcc8ccc8dcc8ecc8fce000f424092ce001e8480ce002dc6c03c05cd0384",
    "hex",
  ),
);

const chainId = chainIdFromString("funded-policy-test");
const proposerKey = new Uint8Array(32).fill(1);
const approverKey = new Uint8Array(32).fill(2);
const policyContext = {
  proposalId: 1n,
  registryVersion: 3n,
  threshold: 2,
  proposer: pubkeyToOwner(getPublicKey(proposerKey)),
  createdHeight: 42n,
  createdMs: 1_000n,
  expiryMs: 2_000n,
};

function pendingRow(
  id: bigint,
  tag: number,
  actionBytes: Uint8Array,
  contentHash: Uint8Array,
): unknown[] {
  const {
    registryVersion,
    threshold,
    proposer,
    createdHeight,
    createdMs,
    expiryMs,
  } = policyContext;
  return [
    id,
    "Pending",
    "Pending",
    registryVersion,
    threshold,
    proposer,
    [],
    [],
    createdHeight,
    createdMs,
    expiryMs,
    tag,
    new Decoder({ useBigInt64: true }).decode(actionBytes),
    actionBytes,
    contentHash,
  ];
}

it("signs a funded policy proposal with the canonical Wire payload", () => {
  const proposal = {
    type: "ProposeAdminAction",
    data: {
      proposer: policyContext.proposer,
      registryVersion: policyContext.registryVersion,
      action: policy,
    },
  } satisfies GovernanceAction;
  const payload = encodePayloadBytes(proposal);
  expect(payload.slice(-canonicalPolicy.length)).toEqual(canonicalPolicy);
  expect(
    decodeTx(signAndEncode(chainId, proposal, 1n, proposerKey)).action,
  ).toEqual(proposal);
  expect(
    decodeSigningMessage(
      signingMessage(chainId, ActionType.ProposeAdminAction, 1n, payload),
    ),
  ).toMatchObject({ action: proposal, decodeError: null });
});

it("rebuilds the approval and its commitment from a pending funded proposal", () => {
  const contentHash = adminProposalContentHash({
    chainId,
    ...policyContext,
    action: policy,
  });
  const page = decodeProposalPage([
    [pendingRow(1n, 0x27, canonicalPolicy, contentHash)],
    null,
  ]);
  const row = page.proposals[0]!;
  expect(row).toMatchObject({
    actionTag: 0x27,
    action: policy,
    actionError: null,
    actionCanonicalBytes: canonicalPolicy,
  });
  const action = row.action;
  if (action?.kind !== "SetFundedWithdrawalPolicy")
    throw new Error("Missing funded policy");
  const {
    proposalId,
    registryVersion,
    threshold,
    proposer,
    createdHeight,
    createdMs,
    expiryMs,
  } = row;
  const context = {
    proposalId,
    registryVersion,
    threshold,
    proposer,
    createdHeight,
    createdMs,
    expiryMs,
  };
  const rebuiltHash = adminProposalContentHash({ chainId, ...context, action });
  expect(rebuiltHash).toEqual(row.contentHash);
  expect(
    adminProposalContentHash({
      chainId,
      ...context,
      action: {
        ...policy,
        value: { ...policy.value, admissionBudgetSeconds: 901n },
      },
    }),
  ).not.toEqual(row.contentHash);
  const approval = {
    type: "ApproveAdminAction",
    data: {
      ...context,
      approver: pubkeyToOwner(getPublicKey(approverKey)),
      action,
      contentHash: rebuiltHash,
    },
  } satisfies GovernanceAction;
  const payload = encodePayloadBytes(approval);
  expect(
    decodeTx(signAndEncode(chainId, approval, 2n, approverKey)).action,
  ).toEqual(approval);
  expect(
    decodeSigningMessage(
      signingMessage(chainId, ActionType.ApproveAdminAction, 2n, payload),
    ),
  ).toMatchObject({ action: approval, decodeError: null });
});

it("keeps readable legacy proposals and the bytes of unreadable stored proposals", () => {
  const encoder = new Encoder({ useBigInt64: true });
  const legacyBytes = encoder.encode("UnpauseBridge");
  const unreadableBytes = encoder.encode({ UnknownStoredAction: [] });
  const contentHash = new Uint8Array(32).fill(3);
  const page = decodeProposalPage([
    [
      pendingRow(1n, 0xff, unreadableBytes, contentHash),
      pendingRow(2n, 6, legacyBytes, contentHash),
    ],
    3,
  ]);
  expect(page.nextCursor).toBe(3n);
  expect(page.proposals[0]).toMatchObject({
    proposalId: 1n,
    actionTag: 0xff,
    action: null,
    actionError: expect.any(String),
    actionCanonicalBytes: unreadableBytes,
    contentHash,
  });
  expect(page.proposals[1]).toMatchObject({
    proposalId: 2n,
    action: { kind: "UnpauseBridge" },
    actionError: null,
    actionCanonicalBytes: legacyBytes,
    contentHash,
  });
  expect(() =>
    decodeProposalPage([
      [pendingRow(3n, 6, canonicalPolicy, contentHash)],
      null,
    ]),
  ).toThrow("does not match SetFundedWithdrawalPolicy tag 39");
});
