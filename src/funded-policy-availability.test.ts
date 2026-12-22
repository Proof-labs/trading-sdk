import { Decoder, Encoder } from "@msgpack/msgpack";
import { expect, it } from "vitest";
import { decodeTx } from "./codec.js";
import { decodeProposalPage } from "./governance-query.js";
import { ActionType } from "./types.js";
import { getWasm } from "./wasm-loader.js";

function fundedPolicyProposal(): Uint8Array {
  return getWasm().encode_payload(ActionType.ProposeAdminAction, {
    proposer: new Uint8Array(20),
    registry_version: 1n,
    action: {
      SetFundedWithdrawalPolicy: {
        deployment: new Uint8Array(32),
        registry_epoch: 1n,
        program: new Uint8Array(32),
        proof_genesis: new Uint8Array(32),
        solana_genesis: new Uint8Array(32),
        bridge_minimum: 1n,
        withdrawal: { fee_micro_usdc: 1n, min_withdrawal_micro_usdc: 1n },
        max_age_seconds: 1n,
        max_future_skew_seconds: 1n,
        admission_budget_seconds: 1n,
      },
    },
  });
}

it("does not decode a funded policy as a supported admin proposal", () => {
  const wire = new Encoder({ useBigInt64: true }).encode([
    2,
    ActionType.ProposeAdminAction,
    1n,
    fundedPolicyProposal(),
    new Uint8Array(32),
    new Uint8Array(64),
  ]);
  expect(() => decodeTx(wire)).toThrow(
    "unsupported governance action: SetFundedWithdrawalPolicy",
  );
});

it("keeps other proposals readable when a funded policy is on the page", () => {
  const [, , fundedPolicy] = new Decoder({ useBigInt64: true }).decode(
    fundedPolicyProposal(),
  ) as [unknown, unknown, unknown];
  const encoder = new Encoder({ useBigInt64: true });
  const proposer = new Uint8Array(20);
  const contentHash = new Uint8Array(32);
  const pendingProposal = (id: number, tag: number, action: unknown) => [
    id,
    "Pending",
    "Pending",
    1, // registry version
    2, // threshold
    proposer,
    [], // approvals
    [], // rejections
    1, // created height
    1000, // created ms
    2000, // expiry ms
    tag,
    action,
    encoder.encode(action),
    contentHash,
  ];
  const page = decodeProposalPage([
    [
      pendingProposal(1, 0x27, fundedPolicy),
      pendingProposal(2, 6, "UnpauseBridge"),
    ],
    3,
  ]);
  expect(page.nextCursor).toBe(3n);
  expect(page.proposals[0]).toMatchObject({
    proposalId: 1n,
    actionTag: 0x27,
    action: null,
    actionError: "unsupported governance action: SetFundedWithdrawalPolicy",
    actionCanonicalBytes: encoder.encode(fundedPolicy),
    contentHash,
  });
  expect(page.proposals[1]?.action).toEqual({ kind: "UnpauseBridge" });
});
